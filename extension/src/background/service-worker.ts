import { registerBadge } from "./badge";
import {
  clearObservation,
  networkMessage,
  resetObservationState,
  startObservation,
  stopObservation,
} from "./network-handler.js";
import {
  authorizeContentSender,
  invalidRequest,
  isExtensionUiSender,
  type MonitoringServiceDeps,
  type TabLookupAdapter,
} from "./sender-auth.js";
import { isPolicyKey } from "../shared/storage-reads";
import { policyKey, ruleKey } from "../shared/policy";
import { isSafeEventId } from "../shared/validation";
import { getChromeRuntime } from "../shared/chrome-runtime.js";
import {
  normalizeContentInteractionsFromSender,
  resolveSenderOriginUrl,
} from "../shared/field-event-normalizer.js";
import type {
  ExtensionRuntimeResponse,
  ExtensionStatusSnapshot,
  MonitoringRuntimeRequest,
  MonitoringRuntimeResponse,
  MonitoringStateSummary,
  NetworkFrameReadiness,
  PersistedMonitoringState,
} from "../shared/types.js";
import {
  isExtensionRuntimeRequest,
  isMonitoringRuntimeRequest,
} from "../shared/validation.js";
import {
  ChromeStorageMonitoringStore,
  RECOVERY_KEY,
  getChromeSessionHistoryAdapter,
  preparePrivateSession,
} from "../storage/monitoring-store.js";
import {
  ChromeSessionMonitoringStore,
  getChromeSessionStorageAdapter,
  type SessionMonitoringRepository,
} from "../storage/session-store.js";
import {
  PermissionsManager,
  getChromePermissionsAdapter,
  isMonitorableOrigin,
  resolveSiteAccessAndStatus,
  toMonitorablePageOrigin,
} from "./permissions.js";
import {
  ScriptRegistry,
  getChromeScriptingAdapter,
} from "./script-registry.js";

export { isExtensionUiSender, networkMessage };
export type { MonitoringServiceDeps, TabLookupAdapter };

const serviceWorkerStartedAt = Date.now();
let listenersRegistered = false;
let sharedRuntimeDeps: MonitoringServiceDeps | undefined;

export function resetServiceWorkerListenersForTesting(): void {
  resetObservationState();
  listenersRegistered = false;
  sharedRuntimeDeps = undefined;
}

export function getSharedRuntimeDepsForTesting():
  | MonitoringServiceDeps
  | undefined {
  return sharedRuntimeDeps;
}

export function createStatusSnapshot(
  manifest: Pick<chrome.runtime.Manifest, "name" | "version" | "permissions">,
  startedAt: number = serviceWorkerStartedAt,
): ExtensionStatusSnapshot {
  return {
    ok: true,
    extensionName: manifest.name,
    extensionVersion: manifest.version,
    serviceWorkerStartedAt: startedAt,
    permissionsDeclared: manifest.permissions ?? [],
  };
}

export function handleRuntimeMessage(
  message: unknown,
  sender: chrome.runtime.MessageSender,
  runtimeId: string | undefined,
  manifest: Pick<chrome.runtime.Manifest, "name" | "version" | "permissions">,
  startedAt: number = serviceWorkerStartedAt,
): ExtensionRuntimeResponse {
  if (runtimeId !== undefined && sender.id !== runtimeId) {
    return {
      ok: false,
      errorCode: "INVALID_REQUEST",
      message: "Rejected message from an untrusted sender.",
    };
  }

  if (!isExtensionRuntimeRequest(message)) {
    return {
      ok: false,
      errorCode: "INVALID_REQUEST",
      message: "Unsupported or malformed runtime request.",
    };
  }

  return createStatusSnapshot(manifest, startedAt);
}

async function buildMonitoringStateSummary(
  state: PersistedMonitoringState,
  deps: MonitoringServiceDeps,
  requestedOrigin?: string,
  requestedTabId?: number,
): Promise<MonitoringStateSummary> {
  let tab: chrome.tabs.Tab | undefined;
  if (requestedTabId !== undefined) {
    try {
      tab = await deps.tabs.get(requestedTabId);
    } catch {
      tab = undefined;
    }
  }

  const isIncognito = tab?.incognito === true;

  let currentOrigin: string | null = null;
  if (!isIncognito) {
    if (requestedTabId !== undefined) {
      currentOrigin =
        tab?.url !== undefined ? toMonitorablePageOrigin(tab.url) : null;
    } else if (
      requestedOrigin !== undefined &&
      isMonitorableOrigin(requestedOrigin)
    ) {
      currentOrigin = requestedOrigin;
    }
  }

  const hasTempTab =
    !isIncognito &&
    tab !== undefined &&
    requestedTabId !== undefined &&
    currentOrigin !== null
      ? await deps.sessionStore.hasActiveTab(requestedTabId, currentOrigin)
      : false;
  const hasPersistent =
    !isIncognito && currentOrigin !== null
      ? await deps.permissionsManager.hasOriginPermission(currentOrigin)
      : false;
  const isPersistentScriptRegistered =
    !isIncognito &&
    currentOrigin !== null &&
    hasPersistent &&
    deps.scriptRegistry !== undefined
      ? await deps.scriptRegistry.isOriginRegistered(currentOrigin)
      : false;
  const isTabScriptReady =
    !isIncognito &&
    tab !== undefined &&
    requestedTabId !== undefined &&
    currentOrigin !== null
      ? await deps.sessionStore.hasReadyTab(requestedTabId, currentOrigin)
      : false;

  const hasCapability =
    deps.hasMonitoringCapability ?? deps.scriptRegistry !== undefined;

  const { siteAccessMode, status } = resolveSiteAccessAndStatus({
    isIncognito,
    currentOrigin,
    globalEnabled: state.globalEnabled,
    pausedOrigins: state.pausedOrigins,
    hasPersistentOriginPermission: hasPersistent,
    hasTemporaryTabAccess: hasTempTab,
    hasMonitoringCapability: hasCapability,
    isPersistentScriptRegistered,
    isTabScriptReady,
  });

  const originEvents =
    currentOrigin !== null
      ? state.events.filter((event) => event.pageOrigin === currentOrigin)
      : [];
  const latestOriginEvent =
    originEvents.length > 0
      ? (originEvents[originEvents.length - 1] ?? null)
      : null;

  return {
    globalEnabled: state.globalEnabled,
    status,
    siteAccessMode,
    currentOrigin,
    totalEventCount: state.events.length + state.networkEvents.length,
    originEventCount:
      originEvents.length +
      state.networkEvents.filter((e) => e.pageOrigin === currentOrigin).length,
    droppedEventCount: state.droppedEventCount + state.droppedNetworkEventCount,
    capacityEvictions: state.capacityEvictions ?? 0,
    legacyNetworkLoss: state.legacyNetworkLoss ?? 0,
    latestOriginEvent,
    pausedOrigins: state.pausedOrigins,
    authorizedOrigins: state.authorizedOrigins,
  };
}

const stoppedSubframesBySession = new WeakMap<
  SessionMonitoringRepository,
  Map<string, Map<number, Set<number>>>
>();

function recordStoppedSubframe(
  sessionStore: SessionMonitoringRepository,
  frame: NetworkFrameReadiness,
): void {
  if (frame.frameId <= 0) {
    return;
  }
  let byOrigin = stoppedSubframesBySession.get(sessionStore);
  if (!byOrigin) {
    byOrigin = new Map();
    stoppedSubframesBySession.set(sessionStore, byOrigin);
  }
  let byTab = byOrigin.get(frame.pageOrigin);
  if (!byTab) {
    byTab = new Map();
    byOrigin.set(frame.pageOrigin, byTab);
  }
  let frameIds = byTab.get(frame.tabId);
  if (!frameIds) {
    frameIds = new Set();
    byTab.set(frame.tabId, frameIds);
  }
  frameIds.add(frame.frameId);
}

function clearStoppedSubframe(
  sessionStore: SessionMonitoringRepository,
  origin: string,
  tabId: number,
  frameId: number,
): void {
  const byOrigin = stoppedSubframesBySession.get(sessionStore);
  const byTab = byOrigin?.get(origin);
  const frameIds = byTab?.get(tabId);
  if (!frameIds) {
    return;
  }
  frameIds.delete(frameId);
  if (frameIds.size === 0) {
    byTab?.delete(tabId);
  }
  if (byTab?.size === 0) {
    byOrigin?.delete(origin);
  }
}

function clearStoppedSubframesForTab(
  sessionStore: SessionMonitoringRepository,
  tabId: number,
): void {
  const byOrigin = stoppedSubframesBySession.get(sessionStore);
  if (!byOrigin) {
    return;
  }
  for (const [origin, byTab] of byOrigin) {
    byTab.delete(tabId);
    if (byTab.size === 0) {
      byOrigin.delete(origin);
    }
  }
}

async function stopDocument(deps: MonitoringServiceDeps, frame: NetworkFrameReadiness) {
  if (!frame.documentId) return;
  await deps.tabs.sendMessage?.(frame.tabId, { type: "STOP_FIELD_MONITORING" }, frame.documentId)
    .catch(() => undefined);
  await deps.sessionStore.removeReadyNetworkFrame?.(
    frame.tabId, frame.frameId, frame.pageOrigin, frame.documentId,
  );
  recordStoppedSubframe(deps.sessionStore, frame);
}

async function stopReadyTabs(
  deps: MonitoringServiceDeps,
  filterOrigin?: string,
): Promise<void> {
  const sessionState = await deps.sessionStore.getState();
  for (const frame of sessionState.readyNetworkFrames) {
    if (filterOrigin === undefined || frame.pageOrigin === filterOrigin)
      await stopDocument(deps, frame);
  }
  const targets =
    filterOrigin === undefined
      ? sessionState.readyTabs
      : sessionState.readyTabs.filter(
          (entry) => entry.pageOrigin === filterOrigin,
        );

  for (const entry of targets) {
    if (sessionState.readyNetworkFrames.some((frame) =>
      frame.tabId === entry.tabId && frame.frameId === 0 && frame.documentId)) continue;
    if (deps.tabs.sendMessage !== undefined) {
      await deps.tabs
        .sendMessage(entry.tabId, { type: "STOP_FIELD_MONITORING" })
        .catch(() => undefined);
    }
    await deps.sessionStore.removeReadyTab(entry.tabId);
  }
}

async function restartEligibleTabsAfterUnpause(
  deps: MonitoringServiceDeps,
  state: PersistedMonitoringState,
  filterOrigin?: string,
): Promise<void> {
  if (!state.globalEnabled || deps.scriptRegistry === undefined) {
    return;
  }

  let openTabs: chrome.tabs.Tab[];
  try {
    openTabs = await deps.tabs.query({});
  } catch {
    return;
  }

  const filterHasPersistent =
    filterOrigin !== undefined && !state.pausedOrigins.includes(filterOrigin)
      ? await deps.permissionsManager.hasOriginPermission(filterOrigin)
      : false;
  const openTabMap = new Map<number, chrome.tabs.Tab>();
  const reinjectedAllFramesTabs = new Set<number>();

  for (const tab of openTabs) {
    const tabId = tab.id;
    if (
      typeof tabId !== "number" ||
      !Number.isInteger(tabId) ||
      tabId < 0 ||
      tab.incognito
    ) {
      continue;
    }
    openTabMap.set(tabId, tab);

    const origin =
      tab.url !== undefined ? toMonitorablePageOrigin(tab.url) : null;
    if (origin === null) {
      continue;
    }
    if (state.pausedOrigins.includes(origin)) {
      continue;
    }

    if (filterOrigin !== undefined && origin !== filterOrigin) {
      if (
        filterHasPersistent &&
        (await deps.permissionsManager.hasOriginPermission(origin))
      ) {
        await deps.scriptRegistry.injectMonitor(tabId, { allFrames: true });
        reinjectedAllFramesTabs.add(tabId);
      }
      continue;
    }

    const hasTempTab = await deps.sessionStore.hasActiveTab(tabId, origin);
    const hasPersistent =
      await deps.permissionsManager.hasOriginPermission(origin);
    if (!hasTempTab && !hasPersistent) {
      continue;
    }

    const alreadyReady = await deps.sessionStore.hasReadyTab(tabId, origin);
    if (alreadyReady) {
      continue;
    }

    await deps.scriptRegistry.injectMonitor(tabId, {
      allFrames: hasPersistent,
    });
    if (hasPersistent) {
      reinjectedAllFramesTabs.add(tabId);
    }
  }

  const byOrigin = stoppedSubframesBySession.get(deps.sessionStore);
  if (!byOrigin) {
    return;
  }
  const candidateOrigins =
    filterOrigin !== undefined ? [filterOrigin] : [...byOrigin.keys()];
  for (const subOrigin of candidateOrigins) {
    if (state.pausedOrigins.includes(subOrigin)) {
      continue;
    }
    const byTab = byOrigin.get(subOrigin);
    if (!byTab) {
      continue;
    }
    byOrigin.delete(subOrigin);
    if (!(await deps.permissionsManager.hasOriginPermission(subOrigin))) {
      continue;
    }
    for (const [tabId, frameIds] of byTab) {
      if (reinjectedAllFramesTabs.has(tabId) || !openTabMap.has(tabId)) {
        continue;
      }
      await deps.scriptRegistry.injectMonitor(tabId, {
        allFrames: false,
        frameIds: [...frameIds],
      });
    }
  }
}

async function handleRecordFieldInteractions(
  request: Extract<
    MonitoringRuntimeRequest,
    { readonly type: "RECORD_FIELD_INTERACTIONS" }
  >,
  sender: chrome.runtime.MessageSender,
  deps: MonitoringServiceDeps,
  now: number,
): Promise<MonitoringRuntimeResponse> {
  const normalized = normalizeContentInteractionsFromSender(
    request,
    sender,
    now,
  );
  if (!normalized.ok) {
    return invalidRequest(normalized.message);
  }

  const firstEvent = normalized.events[0];
  if (!firstEvent) {
    return invalidRequest("Empty field interaction batch.");
  }

  const { tabId, pageOrigin } = firstEvent;
  if (!isMonitorableOrigin(pageOrigin)) {
    return invalidRequest("Monitoring is unavailable for this origin.");
  }

  const state = await deps.monitoringStore.getState(now);
  if (!state.globalEnabled) {
    return invalidRequest("Monitoring is paused globally.");
  }
  if (state.pausedOrigins.includes(pageOrigin)) {
    return invalidRequest("Monitoring is paused for this origin.");
  }

  const hasTempTab = sender.frameId === 0 && await deps.sessionStore.hasActiveTab(tabId, pageOrigin);
  const hasPersistent =
    await deps.permissionsManager.hasOriginPermission(pageOrigin);
  if (!hasTempTab && !hasPersistent) {
    return invalidRequest(
      "Monitoring is not authorized for this tab or origin.",
    );
  }

  if (sender.documentId && (sender.frameId === undefined ||
      !await deps.sessionStore.hasReadyNetworkFrame?.(tabId, sender.frameId, pageOrigin, sender.documentId)))
    return invalidRequest("Field document is no longer active.");

  const result = await deps.monitoringStore.appendEvents(
    normalized.events,
    now,
    true,
  );
  return {
    ok: true,
    kind: "EVENTS_RECORDED",
    recordedCount: result.recordedCount,
    deduplicatedCount: result.deduplicatedCount,
  };
}

// The sender lifecycle is a snapshot. A stop or a replacement can arrive while
// the worker awaits permission checks. Only track handshakes still in flight.
type PendingFrame = { documentId: string };
const pendingFrames = new WeakMap<SessionMonitoringRepository, Map<string, PendingFrame>>();

function frameKey(tabId: number, frameId: number) {
  return String(tabId) + ":" + String(frameId);
}

async function handleFieldMonitorReady(
  sender: chrome.runtime.MessageSender,
  deps: MonitoringServiceDeps,
  now: number,
): Promise<MonitoringRuntimeResponse> {
  const tabId = sender.tab?.id;
  const { frameId, documentId } = sender;
  if (frameId !== undefined && (!Number.isInteger(frameId) || frameId < 0))
    return invalidRequest("Invalid frame.");
  if (documentId === undefined && (frameId === undefined || frameId === 0))
    return recordReadiness(sender, deps, now, () => true);
  if (tabId === undefined || !Number.isInteger(tabId) || tabId < 0 || sender.tab?.incognito ||
      frameId === undefined || !documentId || !isSafeEventId(documentId))
    return invalidRequest("Missing frame or invalid document.");
  const pending = pendingFrames.get(deps.sessionStore) ?? new Map<string, PendingFrame>();
  pendingFrames.set(deps.sessionStore, pending);
  const key = frameKey(tabId, frameId);
  const token = { documentId };
  pending.set(key, token);
  const current = () => pending.get(key) === token;
  try {
    return await recordReadiness(sender, deps, now, current);
  } finally {
    if (current()) pending.delete(key);
  }
}

async function recordReadiness(
  sender: chrome.runtime.MessageSender,
  deps: MonitoringServiceDeps,
  now: number,
  current: () => boolean,
): Promise<MonitoringRuntimeResponse> {
  const rawTabId = sender.tab?.id;
  const initialOrigin = toMonitorablePageOrigin(resolveSenderOriginUrl(sender));
  const originEpoch = initialOrigin ? deps.sessionStore.getOriginCleanupEpoch?.(initialOrigin) : undefined;
  const initialCleanupEpoch =
    typeof rawTabId === "number" &&
    Number.isInteger(rawTabId) &&
    rawTabId >= 0 &&
    deps.sessionStore.getTabCleanupEpoch !== undefined
      ? deps.sessionStore.getTabCleanupEpoch(rawTabId)
      : undefined;

  const auth = await authorizeContentSender(sender, deps, now);
  if (!auth.ok) {
    return auth.error;
  }

  // Revalidate that the tab still exists on the same non-incognito origin.
  let liveTab: chrome.tabs.Tab;
  try {
    liveTab = await deps.tabs.get(auth.tabId);
  } catch {
    return invalidRequest("Target tab is no longer available.");
  }

  const liveOrigin =
    !liveTab.incognito && liveTab.url !== undefined
      ? toMonitorablePageOrigin(liveTab.url)
      : null;
  const child = sender.frameId !== undefined && sender.frameId > 0;
  if (liveTab.incognito || (!child && liveOrigin !== auth.pageOrigin)) {
    return invalidRequest("Target tab navigated or changed origin.");
  }

  // Revalidate current global/origin pause state and persistent permission after yields.
  const latestState = await deps.monitoringStore.getState(now);
  if (!latestState.globalEnabled) {
    return invalidRequest("Monitoring is paused globally.");
  }
  if (latestState.pausedOrigins.includes(auth.pageOrigin)) {
    return invalidRequest("Monitoring is paused for this origin.");
  }

  const hasPersistentNow = await deps.permissionsManager.hasOriginPermission(
    auth.pageOrigin,
  );

  const authorization = {
    tabId: auth.tabId,
    pageOrigin: auth.pageOrigin,
    hasPersistentAuth: hasPersistentNow,
    ...(initialCleanupEpoch !== undefined
      ? { expectedCleanupEpoch: initialCleanupEpoch }
      : {}),
  };
  if (child && (!hasPersistentNow || !sender.documentId))
    return invalidRequest("The frame requires its own site permission and document.");
  if (!current()) return invalidRequest("The document was replaced or stopped.");
  const readyResult = sender.documentId && sender.frameId !== undefined
    ? await deps.sessionStore.addReadyNetworkFrameIfAuthorized?.({
        ...authorization, frameId: sender.frameId, documentId: sender.documentId,
        ...(originEpoch !== undefined ? { expectedOriginCleanupEpoch: originEpoch } : {}),
      })
    : await deps.sessionStore.addReadyTabIfAuthorized(authorization);
  if (!current()) return invalidRequest("The document was replaced or stopped.");
  if (!readyResult?.added) {
    if (initialCleanupEpoch !== undefined &&
        deps.sessionStore.getTabCleanupEpoch?.(auth.tabId) !== initialCleanupEpoch) {
      return { ok: false, errorCode: "INTERNAL_ERROR", message: "Tab cleanup interrupted readiness." };
    }
    return invalidRequest(
      "Monitoring readiness could not be confirmed after tab/authorization changes.",
    );
  }
  if (sender.frameId !== undefined && sender.frameId > 0) {
    clearStoppedSubframe(deps.sessionStore, auth.pageOrigin, auth.tabId, sender.frameId);
  }

  return { ok: true, kind: "MONITOR_READY_RECORDED" };
}

async function handleFieldMonitorStopped(
  sender: chrome.runtime.MessageSender,
  deps: MonitoringServiceDeps,
): Promise<MonitoringRuntimeResponse> {
  if (sender.tab?.incognito === true) {
    return invalidRequest("Incognito monitoring is disabled.");
  }

  const tabId = sender.tab?.id;
  if (typeof tabId !== "number" || !Number.isInteger(tabId) || tabId < 0) {
    return invalidRequest("Sender tab ID is missing or invalid.");
  }

  const pageOrigin = toMonitorablePageOrigin(resolveSenderOriginUrl(sender));
  if (pageOrigin === null) {
    return invalidRequest("Monitoring is unavailable for this origin.");
  }

  if (sender.documentId && sender.frameId !== undefined) {
    const pending = pendingFrames.get(deps.sessionStore);
    const key = frameKey(tabId, sender.frameId);
    if (pending?.get(key)?.documentId === sender.documentId) pending.delete(key);
    await deps.sessionStore.removeReadyNetworkFrame?.(tabId, sender.frameId, pageOrigin, sender.documentId);
  } else if (sender.frameId !== undefined && sender.frameId !== 0) {
    // An old, unidentifiable child cannot tear down a live document.
    return { ok: true, kind: "MONITOR_STOPPED_RECORDED" };
  } else if (deps.sessionStore.removeReadyTabForOrigin !== undefined) {
    await deps.sessionStore.removeReadyTabForOrigin(tabId, pageOrigin);
  } else {
    const state = await deps.sessionStore.getState();
    const matchesOrigin = state.readyTabs.some(
      (entry) => entry.tabId === tabId && entry.pageOrigin === pageOrigin,
    );
    if (matchesOrigin) {
      await deps.sessionStore.removeReadyTab(tabId);
    }
  }

  return { ok: true, kind: "MONITOR_STOPPED_RECORDED" };
}

export async function handleMonitoringMessage(
  message: unknown,
  sender: chrome.runtime.MessageSender,
  deps: MonitoringServiceDeps,
): Promise<MonitoringRuntimeResponse> {
  if (deps.runtimeId !== undefined && sender.id !== deps.runtimeId) {
    return invalidRequest("Rejected message from an untrusted sender.");
  }

  if (!isMonitoringRuntimeRequest(message)) {
    return invalidRequest("Unsupported or malformed runtime request.");
  }

  const now = (deps.now ?? Date.now)();
  if (sender.documentLifecycle && sender.documentLifecycle !== "active" &&
      message.type !== "FIELD_MONITOR_STOPPED")
    return invalidRequest("The document is inactive.");

  if (message.type === "RECORD_FIELD_INTERACTIONS") {
    return handleRecordFieldInteractions(message, sender, deps, now);
  }

  if (message.type === "FIELD_MONITOR_READY") {
    return handleFieldMonitorReady(sender, deps, now);
  }

  if (message.type === "FIELD_MONITOR_STOPPED") {
    return handleFieldMonitorStopped(sender, deps);
  }

  if (message.type === "RECORD_MONITORING_LIMITATION") {
    const auth = await authorizeContentSender(sender, deps, now);
    if (!auth.ok) {
      return auth.error;
    }
    const result = await deps.monitoringStore.recordLimitation(
      {
        limitationId: message.limitationId,
        droppedCount: message.droppedCount,
        clientTimestamp: message.timestamp,
      },
      now,
    );
    if (!result.ok) {
      return {
        ok: false,
        errorCode: result.errorCode,
        message: result.message,
      };
    }
    return {
      ok: true,
      kind: "LIMITATION_RECORDED",
      applied: result.applied,
      totalDroppedEventCount: result.totalDroppedEventCount,
    };
  }

  if (!isExtensionUiSender(sender, deps.runtimeId)) {
    return invalidRequest(
      "Control requests are restricted to extension UI contexts.",
    );
  }

  switch (message.type) {
    case "GET_MONITORING_STATE": {
      const state = await deps.monitoringStore.getState(now);
      const summary = await buildMonitoringStateSummary(
        state,
        deps,
        message.pageOrigin,
        message.tabId,
      );
      return { ok: true, kind: "MONITORING_STATE", summary };
    }
    case "SET_GLOBAL_MONITORING": {
      const state = await deps.monitoringStore.setGlobalEnabled(
        message.enabled,
        now,
      );
      if (!message.enabled) {
        await stopReadyTabs(deps);
      } else {
        await restartEligibleTabsAfterUnpause(deps, state);
      }
      const summary = await buildMonitoringStateSummary(state, deps);
      return { ok: true, kind: "MONITORING_STATE", summary };
    }
    case "SET_ORIGIN_PAUSED": {
      if (!isMonitorableOrigin(message.pageOrigin)) {
        return invalidRequest("Monitoring is unavailable for this origin.");
      }
      const state = await deps.monitoringStore.setOriginPaused(
        message.pageOrigin,
        message.paused,
        now,
      );
      if (message.paused) {
        await stopReadyTabs(deps, message.pageOrigin);
      } else if (state.globalEnabled) {
        await restartEligibleTabsAfterUnpause(deps, state, message.pageOrigin);
      }
      const summary = await buildMonitoringStateSummary(
        state,
        deps,
        message.pageOrigin,
      );
      return { ok: true, kind: "MONITORING_STATE", summary };
    }
    case "CLEAR_MONITORING_HISTORY": {
      if (message.scope === "all") {
        const result = await deps.monitoringStore.clearAllHistory(now);
        return {
          ok: true,
          kind: "HISTORY_CLEARED",
          removedCount: result.removedCount,
        };
      }
      const targetOrigin = message.pageOrigin;
      if (targetOrigin === undefined || !isMonitorableOrigin(targetOrigin)) {
        return invalidRequest("Invalid normalized pageOrigin.");
      }
      const result = await deps.monitoringStore.clearOriginHistory(
        targetOrigin,
        now,
      );
      return {
        ok: true,
        kind: "HISTORY_CLEARED",
        removedCount: result.removedCount,
      };
    }
    case "ACTIVATE_TAB_MONITORING": {
      let tab: chrome.tabs.Tab;
      try {
        tab = await deps.tabs.get(message.tabId);
      } catch {
        return invalidRequest("Target tab is unavailable.");
      }

      if (!tab.active) {
        return invalidRequest("Target tab is not active.");
      }

      let activeTabsInWindow: chrome.tabs.Tab[];
      try {
        activeTabsInWindow = await deps.tabs.query({
          active: true,
          lastFocusedWindow: true,
        });
      } catch {
        return invalidRequest("Unable to verify active tab in window.");
      }

      if (
        !activeTabsInWindow.some((activeTab) => activeTab.id === message.tabId)
      ) {
        return invalidRequest(
          "Target tab is not the active tab in the current window.",
        );
      }

      if (tab.incognito) {
        return invalidRequest("Incognito monitoring is disabled.");
      }

      const pageOrigin = toMonitorablePageOrigin(tab.url ?? "");
      if (pageOrigin === null) {
        return invalidRequest(
          "Active tab uses a restricted or unsupported URL.",
        );
      }

      await deps.sessionStore.addActiveTab(message.tabId, pageOrigin);

      if (deps.scriptRegistry !== undefined) {
        const injected = await deps.scriptRegistry.injectActiveTabMonitor(
          message.tabId,
        );
        if (!injected) {
          await deps.sessionStore.removeTab(message.tabId);
          return {
            ok: false,
            errorCode: "INTERNAL_ERROR",
            message:
              "Unable to inject field monitoring script into the active tab.",
          };
        }

        let postTab: chrome.tabs.Tab | undefined;
        try {
          postTab = await deps.tabs.get(message.tabId);
        } catch {
          postTab = undefined;
        }

        const postOrigin =
          postTab !== undefined &&
          !postTab.incognito &&
          postTab.url !== undefined
            ? toMonitorablePageOrigin(postTab.url)
            : null;
        const stillAuthorized =
          postOrigin === pageOrigin &&
          (await deps.sessionStore.hasActiveTab(message.tabId, pageOrigin));

        if (!stillAuthorized) {
          await deps.sessionStore.removeTab(message.tabId);
          if (postTab !== undefined && deps.tabs.sendMessage !== undefined) {
            await deps.tabs
              .sendMessage(message.tabId, { type: "STOP_FIELD_MONITORING" })
              .catch(() => undefined);
          }
          return invalidRequest(
            "Target tab navigated or closed during activation.",
          );
        }
      }

      return {
        ok: true,
        kind: "TAB_ACTIVATED",
        tabId: message.tabId,
        pageOrigin,
        siteAccessMode: "active_tab_temporary",
      };
    }
    case "SYNC_ORIGIN_PERMISSIONS": {
      const authorizedOrigins =
        await deps.permissionsManager.syncAuthorizedOriginsFromChrome(now);
      await reconcileRevokedReadyTabs(deps, authorizedOrigins);
      return {
        ok: true,
        kind: "PERMISSIONS_SYNCED",
        authorizedOrigins,
      };
    }
  }
}

async function reconcileRevokedReadyTabs(
  deps: MonitoringServiceDeps,
  authorizedOrigins: readonly string[],
): Promise<void> {
  const sessionState = await deps.sessionStore.getState();
  for (const frame of sessionState.readyNetworkFrames) {
    const temporary = frame.frameId === 0 && sessionState.activeTabs.some((tab) =>
      tab.tabId === frame.tabId && tab.pageOrigin === frame.pageOrigin);
    if (!temporary && !authorizedOrigins.includes(frame.pageOrigin)) await stopDocument(deps, frame);
  }
  for (const entry of sessionState.readyTabs) {
    if (sessionState.readyNetworkFrames.some((frame) =>
      frame.tabId === entry.tabId && frame.frameId === 0 && frame.documentId)) continue;
    const hasTemp = sessionState.activeTabs.some(
      (active) =>
        active.tabId === entry.tabId && active.pageOrigin === entry.pageOrigin,
    );
    const hasPersistent = authorizedOrigins.includes(entry.pageOrigin);
    if (!hasTemp && !hasPersistent) {
      if (deps.tabs.sendMessage !== undefined) {
        await deps.tabs
          .sendMessage(entry.tabId, { type: "STOP_FIELD_MONITORING" })
          .catch(() => undefined);
      }
      await deps.sessionStore.removeReadyTab(entry.tabId);
    }
  }
}

async function syncAndReconcilePermissions(
  deps: MonitoringServiceDeps,
): Promise<void> {
  const authorizedOrigins =
    await deps.permissionsManager.syncAuthorizedOriginsFromChrome();
  await reconcileRevokedReadyTabs(deps, authorizedOrigins);
}

export async function handleExtensionInstalled(
  deps: Pick<MonitoringServiceDeps, "monitoringStore" | "permissionsManager">,
  now: number = Date.now(),
): Promise<void> {
  await deps.monitoringStore.getState(now);
  await deps.permissionsManager.syncAuthorizedOriginsFromChrome(now);
}

export async function handleTabRemovedCleanup(
  tabId: number,
  sessionStore: SessionMonitoringRepository,
): Promise<void> {
  clearStoppedSubframesForTab(sessionStore, tabId);
  await sessionStore.removeTab(tabId);
}

export async function handleTabUpdatedCleanup(
  tabId: number,
  changeInfo: chrome.tabs.TabChangeInfo,
  sessionStore: SessionMonitoringRepository,
  recheck?: (documentId: string) => Promise<unknown>,
): Promise<void> {
  if (changeInfo.status === "loading") {
    clearStoppedSubframesForTab(sessionStore, tabId);
    // A child navigation can also produce a tab-wide loading notification.
    // Clear first, then ask only surviving documents to authenticate again.
    const documents = new Set<string>();
    await sessionStore.removeTab(tabId, frame => {
      if (frame.documentId) documents.add(frame.documentId);
    });
    if (recheck && changeInfo.url === undefined) {
      await Promise.all([...documents].map(async id => {
        try {
          await recheck(id);
        } catch {
          // A departed document or unsupported targeting must not fall back to a broadcast.
        }
      }));
    }
    return;
  }

  if (changeInfo.url !== undefined) {
    const nextOrigin = toMonitorablePageOrigin(changeInfo.url);
    if (nextOrigin === null) {
      clearStoppedSubframesForTab(sessionStore, tabId);
      await sessionStore.removeTab(tabId);
      return;
    }
    await sessionStore.reconcileUrlOrigin(tabId, nextOrigin);
  }
}

function createRuntimeDeps(): MonitoringServiceDeps | undefined {
  const globalWithChrome = globalThis as {
    readonly chrome?: Partial<typeof chrome>;
  };
  const chromeApi = globalWithChrome.chrome;
  const runtime = getChromeRuntime();
  const historyAdapter = getChromeSessionHistoryAdapter();
  const sessionAdapter = getChromeSessionStorageAdapter();
  const permissionsAdapter = getChromePermissionsAdapter();
  const scriptingAdapter = getChromeScriptingAdapter();
  const tabsApi = chromeApi?.tabs;

  if (
    !chromeApi ||
    !runtime ||
    !historyAdapter ||
    !sessionAdapter ||
    !permissionsAdapter ||
    !tabsApi
  ) {
    return undefined;
  }

  const monitoringStore = new ChromeStorageMonitoringStore(historyAdapter);
  const sessionStore = new ChromeSessionMonitoringStore(sessionAdapter);
  const scriptRegistry =
    scriptingAdapter !== undefined
      ? new ScriptRegistry(scriptingAdapter)
      : undefined;
  const permissionsManager = new PermissionsManager(
    permissionsAdapter,
    monitoringStore,
    scriptRegistry,
  );

  const baseDeps: MonitoringServiceDeps = {
    runtimeId: runtime.id,
    monitoringStore,
    sessionStore,
    permissionsManager,
    tabs: {
      get: (tabId: number) => tabsApi.get(tabId),
      query: (queryInfo: chrome.tabs.QueryInfo) => tabsApi.query(queryInfo),
      sendMessage: (tabId, msg, documentId) =>
        tabsApi.sendMessage(tabId, msg, documentId ? { documentId } : { frameId: 0 }),
    },
    hasMonitoringCapability: scriptRegistry !== undefined,
  };

  if (scriptRegistry !== undefined) {
    return {
      ...baseDeps,
      scriptRegistry,
    };
  }

  return baseDeps;
}

function getOrCreateRuntimeDeps(): MonitoringServiceDeps | undefined {
  if (sharedRuntimeDeps !== undefined) {
    return sharedRuntimeDeps;
  }
  const deps = createRuntimeDeps();
  if (deps !== undefined) {
    sharedRuntimeDeps = deps;
  }
  return deps;
}

export function registerServiceWorkerListeners(): void {
  const runtime = getChromeRuntime();
  if (!runtime || listenersRegistered) {
    return;
  }
  listenersRegistered = true;
  const local: Partial<chrome.storage.LocalStorageArea> | undefined =
    (globalThis as { chrome?: { storage?: { local?: Partial<chrome.storage.LocalStorageArea> } } }).chrome?.storage?.local;
  // Register wake-up listeners synchronously. Their history work waits until
  // Chrome confirms that content scripts cannot read local storage.
  const restricted = (async () => {
    try {
      if (!local?.setAccessLevel) return false;
      await local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
      await chrome.storage.session.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
      await preparePrivateSession(chrome.storage);
      return true;
    } catch {
      return false;
    }
  })();
  const privateDeps = async () => await restricted ? getOrCreateRuntimeDeps() : undefined;
  function withPrivateStorage(work: (deps: MonitoringServiceDeps) => Promise<void>) {
    const deps = getOrCreateRuntimeDeps();
    if (deps) void restricted.then(ok => ok ? work(deps) : undefined).catch(() => undefined);
  }
  // Never forward storage change values. Each authorized document requests
  // its own validated settings snapshot using Chrome sender attribution.
  function settingsChanged(changes: Record<string, chrome.storage.StorageChange>) {
    if (changes[RECOVERY_KEY]?.newValue === true) {
      const current = getOrCreateRuntimeDeps();
      if (current) void stopReadyTabs(current).catch(() => undefined);
    }
    const keys = Object.keys(changes);
    if (!keys.some((k) => k.startsWith("ui-") || isPolicyKey(k))) return;
    withPrivateStorage(async deps => {
      const { readyNetworkFrames } = await deps.sessionStore.getState();
      for (const { tabId, pageOrigin, documentId } of readyNetworkFrames) {
        if (!documentId) continue;
        if (keys.some((k) => k.startsWith("ui-") || k === policyKey(pageOrigin) ||
            k.startsWith(ruleKey(pageOrigin, "")))) {
          void chrome.tabs.sendMessage(tabId, "PSS_REFRESH", { documentId }).catch(() => undefined);
        }
      }
    });
  }
  local?.onChanged?.addListener(settingsChanged);
  const sessionArea = (globalThis as { chrome?: { storage?: { session?: Partial<chrome.storage.SessionStorageArea> } } }).chrome?.storage?.session;
  sessionArea?.onChanged?.addListener(settingsChanged);

  runtime.onMessage.addListener(
    (
      message: unknown,
      sender: chrome.runtime.MessageSender,
      sendResponse: (
        response: ExtensionRuntimeResponse | MonitoringRuntimeResponse,
      ) => void,
    ) => {
      if (sender.id !== runtime.id) {
        sendResponse(
          invalidRequest("Rejected message from an untrusted sender."),
        );
        return false;
      }

      if (
        message &&
        typeof message === "object" &&
        "type" in message &&
        typeof message.type === "string" &&
        message.type.startsWith("PSS_")
      ) {
        const deps = getOrCreateRuntimeDeps();
        if (!deps) return false;
        const reply: (result: unknown) => void = sendResponse as (
          result: unknown,
        ) => void;
        void restricted.then((ok) => ok ? networkMessage(message, sender, deps) : false).then(reply, () => {
          reply(false);
        });
        return true;
      }
      if (isExtensionRuntimeRequest(message)) {
        try {
          const manifest = runtime.getManifest();
          const response = handleRuntimeMessage(
            message,
            sender,
            runtime.id,
            manifest,
          );
          sendResponse(response);
        } catch {
          sendResponse({
            ok: false,
            errorCode: "INTERNAL_ERROR",
            message: "Failed to gather extension status.",
          });
        }
        return false;
      }

      if (isMonitoringRuntimeRequest(message)) {
        const deps = getOrCreateRuntimeDeps();
        if (!deps) {
          sendResponse({
            ok: false,
            errorCode: "INTERNAL_ERROR",
            message: "Extension storage or permission APIs are unavailable.",
          });
          return false;
        }

        void restricted.then((ok) => ok
          ? handleMonitoringMessage(message, sender, deps)
          : invalidRequest("Private storage access is unavailable."))
          .then((response) => {
            sendResponse(response);
          })
          .catch(() => {
            sendResponse({
              ok: false,
              errorCode: "INTERNAL_ERROR",
              message: "Failed to process monitoring request.",
            });
          });
        return true;
      }

      sendResponse(invalidRequest("Unsupported or malformed runtime request."));
      return false;
    },
  );

  const globalWithChrome = globalThis as {
    readonly chrome?: Partial<typeof chrome>;
  };
  const chromeApi = globalWithChrome.chrome;
  if (!chromeApi) {
    return;
  }

  const runtimePartial = runtime as Partial<typeof chrome.runtime>;
  void restricted.then(ok => {
    if (!ok) {
      stopObservation();
      const deps = getOrCreateRuntimeDeps();
      if (deps) return stopReadyTabs(deps);
    } else if (chromeApi.action && chromeApi.storage) {
      registerBadge(chromeApi.action, chromeApi.storage.session);
    }
  }).catch(() => undefined);
  runtimePartial.onInstalled?.addListener(() => {
    withPrivateStorage(handleExtensionInstalled);
  });

  startObservation(privateDeps);
  chromeApi.permissions?.onAdded.addListener((grant?: chrome.permissions.Permissions) => {
    withPrivateStorage(async deps => {
      if (grant?.permissions?.includes("webRequest") &&
          await chrome.permissions.contains({ permissions: ["webRequest"] }).catch(() => false))
        startObservation(privateDeps);
      await syncAndReconcilePermissions(deps);
    });
  });

  chromeApi.permissions?.onRemoved.addListener((grant?: chrome.permissions.Permissions) => {
    if (grant?.permissions?.includes("webRequest")) stopObservation();
    else clearObservation();
    withPrivateStorage(syncAndReconcilePermissions);
  });

  chromeApi.tabs?.onRemoved.addListener((tabId: number) => {
    const deps = getOrCreateRuntimeDeps();
    if (deps) {
      void handleTabRemovedCleanup(tabId, deps.sessionStore).catch(
        () => undefined,
      );
    }
  });

  const tabs = chromeApi.tabs;
  tabs?.onUpdated.addListener(
    (tabId: number, changeInfo: chrome.tabs.TabChangeInfo) => {
      const deps = getOrCreateRuntimeDeps();
      if (deps) {
        void handleTabUpdatedCleanup(
          tabId,
          changeInfo,
          deps.sessionStore,
          documentId => tabs.sendMessage(tabId, "PSS_RECHECK", { documentId }),
        ).catch(() => undefined);
      }
    },
  );
}

registerServiceWorkerListeners();
