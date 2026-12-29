import { isMode, isRule, plausibleReport, policyKey, ruleKey } from "../shared/policy.js";
import { sitePreferences } from "../shared/storage-reads.js";
import { getSerializedUtf8Bytes, isContentNetworkAttempt } from "../shared/validation.js";
import { ChromeStorageMonitoringStore, type AppendNetworkEventsResult, type MonitoringRepository } from "../storage/monitoring-store.js";
import { MAX_NETWORK_EVENT_BYTES, type NetworkEvent } from "../shared/types.js";
import { reduceRequest, RequestCorrelation } from "./observation.js";
import {
  authorizeContentSender,
  isExtensionUiSender,
  type MonitoringServiceDeps,
} from "./sender-auth.js";

let observation: RequestCorrelation | undefined;
let receivedMetadata = false;
type ObservationAccess = () => Promise<MonitoringServiceDeps | undefined>;
let resolveRuntimeDeps: ObservationAccess | undefined;
let observationEpoch = 0;

// One open batch per worker store. Keep separate origins independent and
// preserve enqueue order on a change of site. Each message channel stays open
// until storage confirms its own event survived validation and eviction.
interface ReportBatch {
  origin: string;
  events: NetworkEvent[];
  flush: () => void;
  result: Promise<AppendNetworkEventsResult>;
}
const batches = new WeakMap<MonitoringRepository, ReportBatch>();

function saveReport(store: MonitoringRepository, event: NetworkEvent) {
  let batch = batches.get(store);
  if (!batch || batch.origin !== event.pageOrigin) {
    batch?.flush();
    const events: NetworkEvent[] = [];
    const append = store.appendNetworkEvents?.bind(store);
    if (!append) throw new Error("Network storage unavailable");
    let flush!: () => void;
    const result = new Promise<void>(resolve => {
      const timer = setTimeout(() => { flush(); }, 8);
      flush = () => {
        clearTimeout(timer);
        batches.delete(store);
        resolve();
      };
    }).then(() => append(events, Date.now(), true));
    batch = { origin: event.pageOrigin, events, flush, result };
    batches.set(store, batch);
  }
  batch.events.push(event);
  if (batch.events.length >= 20) batch.flush();
  return batch.result;
}

export function clearObservation(): void {
  observationEpoch++;
  receivedMetadata = false;
  observation?.clear();
}

export function resetObservationState(): void {
  observation?.clear();
  observation = undefined;
  receivedMetadata = false;
  resolveRuntimeDeps = undefined;
}

export function stopObservation(): void {
  observation?.clear();
  observation = undefined;
  receivedMetadata = false;
  try {
    (chrome as Partial<typeof chrome>).webRequest?.onBeforeRequest.removeListener(
      onBrowserRequest,
    );
  } catch {
    // Chrome can invalidate the API binding during permission removal.
  }
}

// Called synchronously at worker startup and retried on grants and UI checks.
export function startObservation(
  getDeps: ObservationAccess = resolveRuntimeDeps ?? (() => Promise.resolve(undefined)),
): boolean {
  resolveRuntimeDeps = getDeps;
  try {
    const listener = (chrome as Partial<typeof chrome>).webRequest?.onBeforeRequest;
    if (!listener) {
      stopObservation();
      return false;
    }
    if (observation && listener.hasListener(onBrowserRequest)) return true;
    stopObservation();
    registerObservation(listener, getDeps);
    if (listener.hasListener(onBrowserRequest)) return true;
  } catch {
    // Optional observation must never prevent the rest of the worker from loading.
  }
  stopObservation();
  return false;
}

function registerObservation(
  listener: typeof chrome.webRequest.onBeforeRequest,
  getDeps: ObservationAccess,
): void {
  const pending = new RequestCorrelation((id, scope) => {
    const epoch = observationEpoch;
    const { tabId, frameId, pageOrigin, documentId } = scope;
    void (async () => {
      const deps = await getDeps();
      if (!deps || epoch !== observationEpoch || observation !== pending) return;
      if (
        deps.monitoringStore instanceof ChromeStorageMonitoringStore &&
        (await deps.sessionStore.hasReadyNetworkFrame?.(
          tabId,
          frameId,
          pageOrigin,
          documentId,
        )) &&
        (await chrome.permissions.contains({ permissions: ["webRequest"] }))
      ) {
        await deps.monitoringStore.observeExistingRequest(
          id,
          () => observation === pending && epoch === observationEpoch,
        );
      }
    })().catch(() => undefined);
  });
  listener.addListener(onBrowserRequest, {
    urls: ["http://*/*", "https://*/*"],
    types: ["xmlhttprequest", "ping"],
  });
  observation = pending;
}

function onBrowserRequest(details: chrome.webRequest.WebRequestBodyDetails): void {
  const scope = reduceRequest(details);
  const pending = observation;
  if (!scope || !pending) return;
  const { tabId, frameId, pageOrigin, documentId } = scope;
  const epoch = observationEpoch;
  void pending
    .browser(
      scope,
      async () => {
        const deps = await resolveRuntimeDeps?.();
        if (!deps || epoch !== observationEpoch || pending !== observation) return false;
        return deps.sessionStore.hasReadyNetworkFrame?.(tabId, frameId, pageOrigin, documentId) ?? false;
      },
    )
    .then((ready) => {
      if (ready && pending === observation && epoch === observationEpoch) receivedMetadata = true;
    })
    .catch(() => undefined);
}

export async function networkMessage(
  message: Record<string, unknown>,
  sender: chrome.runtime.MessageSender,
  deps: MonitoringServiceDeps,
): Promise<unknown> {
  const store = deps.monitoringStore;
  const received = Date.now();
  const pending = observation;
  const epoch = observationEpoch;
  if (isExtensionUiSender(sender, deps.runtimeId)) {
    if (message.type === "PSS_OBSERVATION_STATUS") {
      if (!(await chrome.permissions.contains({ permissions: ["webRequest"] }))) {
        stopObservation();
        return "off";
      }
      if (!startObservation()) return "unavailable";
      return receivedMetadata ? "received" : "waiting";
    }
    if (message.type === "PSS_HISTORY") return store.getState();
    if (
      message.type === "PSS_RETENTION" &&
      store instanceof ChromeStorageMonitoringStore &&
      (message.hours === 1 ||
        message.hours === 6 ||
        message.hours === 24 ||
        message.hours === 168)
    ) {
      await store.setRetention(message.hours * 3600000);
      return true;
    }
    return false;
  }
  const auth = await authorizeContentSender(sender, deps, Date.now());
  if (
    !auth.ok ||
    !sender.documentId ||
    sender.frameId === undefined ||
    (sender.documentLifecycle !== undefined &&
      sender.documentLifecycle !== "active") ||
    !(await deps.sessionStore.hasReadyNetworkFrame?.(
      auth.tabId,
      sender.frameId,
      auth.pageOrigin,
      sender.documentId,
    ))
  ) {
    return false;
  }
  if (message.type === "PSS_PREFERENCES") {
    const ui = await chrome.storage.local.get(["ui-language", "ui-dark", "ui-large", "ui-muteAlerts"]);
    const settings = await sitePreferences(chrome.storage.session, auth.pageOrigin);
    for (const key of ["ui-dark", "ui-large", "ui-muteAlerts"]) {
      if (typeof ui[key] === "boolean") settings[key] = ui[key];
    }
    const language: unknown = ui["ui-language"];
    if (language === "en" || language === "hi" || language === "gu")
      settings["ui-language"] = language;
    return settings;
  }
  if (message.type === "PSS_START") {
    await chrome.scripting.executeScript({
      world: "MAIN",
      target: { tabId: auth.tabId, documentIds: [sender.documentId] },
      files: ["page-monitor.js"],
    });
    return true;
  }
  if (message.type === "PSS_OMITTED") {
    const count = message.count;
    if (!(store instanceof ChromeStorageMonitoringStore) || typeof count !== "number" ||
        !Number.isSafeInteger(count) || count < 1 || count > 1_000_000) return false;
    return store.recordNetworkOmissions(auth.pageOrigin, count, received);
  }
  const a = message.attempt;
  if (
    message.type !== "PSS_RECORD" ||
    !isContentNetworkAttempt(a) ||
    !a.evidence ||
    (a.evidence.category !== "none" && !a.evidence.editIds) ||
    !store.appendNetworkEvents
  ) {
    return false;
  }
  const modeKey = policyKey(auth.pageOrigin);
  const destinationKey = ruleKey(auth.pageOrigin, a.destinationOrigin ?? "");
  const diagnostic = "diagnostics:" + auth.pageOrigin;
  const prefs = await chrome.storage.session.get([modeKey, destinationKey, diagnostic]);
  const mode: unknown = prefs[modeKey];
  const rule: unknown = prefs[destinationKey];
  if (
    !plausibleReport(
      a,
      isMode(mode) ? mode : "monitor",
      isRule(rule) ? rule : undefined,
    )
  ) {
    return false;
  }
  const eventId = crypto.randomUUID();
  let event: NetworkEvent = {
    ...a, eventId, timestamp: received, schemaVersion: 1,
    tabId: auth.tabId, frameId: sender.frameId, pageOrigin: auth.pageOrigin,
    isThirdParty: a.destinationOrigin === auth.pageOrigin ? false : "unknown",
    trustProvenance: "main_world_untrusted_page_telemetry",
  };
  if (event.evidence?.sources && getSerializedUtf8Bytes(event) > MAX_NETWORK_EVENT_BYTES) {
    // Keep otherwise valid reports under the existing limit on long origins.
    const evidence = { ...event.evidence };
    delete evidence.sources;
    event = { ...event, evidence };
  }
  if (a.evidence.category === "none" && prefs[diagnostic] !== true) {
    // Nonmatches still disambiguate concurrent Chrome observations in memory.
    if (pending && pending === observation && epoch === observationEpoch)
      pending.page(event, sender.documentId, received);
    return true;
  }
  const retained = saveReport(store, event).then(result =>
    result.recordedCount > 0 && result.state.networkEvents.some(item => item.eventId === eventId),
  );
  if (pending && pending === observation && epoch === observationEpoch) {
    pending.page(event, sender.documentId, received, retained);
  }
  return retained;
}
