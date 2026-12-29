import { credentialField } from "../shared/field-context";
import common from "../shared/alert-messages.json";
import { languageOf, translate, type Language } from "../shared/language";
import { createReadMonitor } from "./read-monitor";
import { installFetchMonitor } from "./fetch-monitor";
import { installXhrMonitor } from "./xhr-monitor";
import { installBeaconMonitor } from "./beacon-monitor";
import {
  captureNativeApis,
  classifyRequestPayload,
  extractSafeDestinationOrigin,
} from "./payload-classifier";
import { createTamperDetector } from "./tamper-detector";
import { classify, matchDetails, type Candidate } from "./match";
import { matchingType } from "../shared/field-context";
import { isMode, type Mode } from "../shared/policy";
import type { ContentNetworkAttempt, MatchEvidence } from "../shared/types";

function start() {
  const NativeEvent = Event;
  const NativeCustomEvent = CustomEvent;
  const nativeJsonStringify = JSON.stringify.bind(JSON);
  const nativeDispatchEvent = window.dispatchEvent.bind(window);
  nativeDispatchEvent(new NativeEvent("pss:dispose"));
  const natives = captureNativeApis();
  const reads = createReadMonitor();
  const fields = new Map<HTMLInputElement, Candidate>();
  let lang: Language = "en";
  function setPromptLanguage(e: Event) {
    lang = languageOf((e as CustomEvent<unknown>).detail);
  }
  let mode: Mode = "monitor";
  let active = false;
  let sequence = 0;
  let sawSubmit = false;
  const changed = new Set<ContentNetworkAttempt["requestApi"]>();
  const submitRoots = new Set<ShadowRoot>();
  function pruneRoots() {
    const activeRoots = new Set<Node>();
    for (const field of fields.keys()) activeRoots.add(field.getRootNode());
    for (const root of submitRoots) {
      if (activeRoots.has(root)) continue;
      root.removeEventListener("submit", submit, true);
      submitRoots.delete(root);
    }
  }
  function configure(e: Event) {
    const detail: unknown = (e as CustomEvent<unknown>).detail;
    if (isMode(detail)) {
      if (
        active &&
        detail !== mode &&
        nativeDispatchEvent(
          new NativeCustomEvent("pss:live", { cancelable: true, detail }),
        )
      ) {
        return;
      }
      mode = detail;
      active = true;
      checkCoverage();
      e.preventDefault();
    }
  }
  function live() {
    try {
      return (
        active &&
        !nativeDispatchEvent(
          new NativeCustomEvent("pss:live", { cancelable: true, detail: mode }),
        )
      );
    } catch {
      return false;
    }
  }
  function pruneFields(now: number) {
    for (const [field, c] of fields) {
      if (!field.isConnected || credentialField(field) || now >= c.expires) {
        fields.delete(field);
      }
    }
  }
  function input(e: Event) {
    if (!e.isTrusted || !live()) return;
    const field = e.composedPath()[0];
    if (!(field instanceof HTMLInputElement)) return;
    reads.forget(field);
    fields.delete(field);
    if (credentialField(field)) return;
    const type = matchingType(field);
    if (!type) return;
    const now = Date.now();
    const candidate = classify(type, field.value, now);
    if (candidate) {
      pruneFields(now);
      if (fields.size >= 16) {
        const oldest = fields.keys().next().value;
        if (oldest) {
          reads.forget(oldest);
          fields.delete(oldest);
        }
      }
      // Submit does not cross a shadow boundary. Observe the edited control's
      // own root before a submit handler can issue a synchronous request.
      const root = field.getRootNode();
      if (root instanceof ShadowRoot && !submitRoots.has(root)) {
        root.addEventListener("submit", submit, true);
        submitRoots.add(root);
      }
      fields.set(field, candidate);
      reads.watch(field, candidate.expires);
    }
  }
  function submit(e: Event) {
    if (e.isTrusted && e.target instanceof HTMLFormElement) {
      sawSubmit = true;
      reads.prune(e.target);
      for (const field of fields.keys())
        if (field.form === e.target) fields.delete(field);
    }
  }
  const ask = window.confirm.bind(window);
  function promptOnce(sequence: number, message: string) {
    // Let the isolated monitor snapshot edit references before confirm blocks.
    nativeDispatchEvent(new NativeCustomEvent("pss:warning", { detail: sequence }));
    return ask(message);
  }
  function report(attempt: ContentNetworkAttempt, body: unknown, query?: string) {
    const now = Date.now();
    pruneFields(now);
    const details = attempt.inspectionStatus !== "inspected_metadata" ? null
      : attempt.payloadType === "none" && !query ? { categories: [], sources: [] }
      : matchDetails(body, fields.values(), now, query, attempt.requestApi === "websocket");
    const result = details?.categories ?? null;
    const category = result?.[0] ?? "none";
    const degraded = changed.has(attempt.requestApi);
    let action: MatchEvidence["action"] =
      result === null || !attempt.destinationOrigin || degraded
        ? "unverified"
        : "observed";
    if (
      action === "observed" &&
      result !== null &&
      category !== "none" &&
      mode !== "monitor" &&
      (attempt.requestApi === "fetch" ||
        attempt.requestApi === "xhr" ||
        attempt.requestApi === "sendBeacon") &&
      ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"].includes(attempt.method)
    ) {
      const hasRule = (rule: string) =>
        !nativeDispatchEvent(
          new NativeCustomEvent("pss:" + rule, {
            cancelable: true,
            detail: attempt.destinationOrigin,
          }),
        );
      action = hasRule("allow")
        ? "allowed"
        : hasRule("cancel")
          ? "cancelled"
          : mode === "warn" &&
              promptOnce(attempt.sequence,
                "Pre-Submit Sniffer · " + attempt.requestApi + " · " + attempt.method +
                "\n" + String(attempt.destinationOrigin) + "\n" +
                result.map(c => translate(common, lang, c)).join(", ") + "\n\n" +
                translate(common, lang, "A recent field matched before an observed submit. Allow this request once?") +
                "\n" + translate(common, lang, "Cancel stops this call. The site may retry."),
              )
            ? "allowed"
            : "cancelled";
    }
    const evidence: MatchEvidence = {
      category,
      ...(details?.categories.length ? { categories: details.categories, sources: details.sources } : {}),
      action,
      timing:
        category !== "none" ? "before" : sawSubmit ? "submit_seen" : "unknown",
    };
    const coverageFlags = [...(attempt.coverageFlags ?? []), "late_injection"];
    if (degraded) coverageFlags.push("wrapper_tampered");
    nativeDispatchEvent(
      new NativeCustomEvent("pss:attempt", {
        detail: nativeJsonStringify({
          ...attempt,
          inspectionStatus: result === null && attempt.inspectionStatus === "inspected_metadata"
            ? "uninspected_opaque" : attempt.inspectionStatus,
          coverageFlags, evidence,
        }),
      }),
    );
    return action === "cancelled";
  }
  const options = {
    globalRef: globalThis,
    natives,
    getBaseOrigin: () => document.baseURI,
    isEnabled: live,
    nextEventId: () => "page_attempt",
    nextSequence: () => ++sequence,
    now: Date.now,
    onAttempt: report,
  };
  // A page-defined getter can throw before an installer reaches its assignment.
  function safely<T>(install: () => T): T | undefined {
    try { return install(); } catch { return undefined; }
  }
  const fetchHandle = safely(() => installFetchMonitor(options));
  const xhr = safely(() => installXhrMonitor(options));
  const beacon = safely(() => installBeaconMonitor(options));
  const socket = safely(() => WebSocket.prototype);
  // eslint-disable-next-line @typescript-eslint/unbound-method -- Reflect.apply restores the caller's receiver
  const original = safely(() => socket?.send);
  const wrapped = function (
    this: WebSocket,
    ...args: Parameters<WebSocket["send"]>
  ) {
    try {
      if (live()) {
        // The connection query belongs to the earlier handshake, never to send().
        const { destinationOrigin } = extractSafeDestinationOrigin(
          this.url,
          null,
          natives,
          { allowRequest: false },
        );
        report(
          {
            eventId: "page_attempt",
            timestamp: Date.now(),
            sequence: ++sequence,
            requestApi: "websocket",
            method: "SEND",
            destinationOrigin,
            ...classifyRequestPayload(args[0], natives),
          },
          args[0],
        );
      }
    } catch {
      /* Keep the native call intact. */
    }
    if (original) Reflect.apply(original, this, args);
  };
  try {
    if (socket && typeof original === "function") socket.send = wrapped;
    else changed.add("websocket");
  } catch {
    changed.add("websocket");
  }
  const fetchCheck = createTamperDetector({
    globalRef: globalThis,
    expectedFetch: fetchHandle?.wrappedFetch,
  });
  const xhrCheck = createTamperDetector({
    globalRef: globalThis,
    expectedXhrOpen: xhr?.wrappedOpen,
    expectedXhrSend: xhr?.wrappedSend,
    xhrPrototype: xhr?.xhrPrototype,
  });
  const beaconCheck = createTamperDetector({
    globalRef: globalThis,
    expectedSendBeacon: beacon?.wrappedSendBeacon,
    navigatorInstance: beacon?.navigatorInstance,
    navigatorPrototype: beacon?.navigatorPrototype,
  });
  function checkCoverage() {
    if (!fetchHandle?.wrappedFetch || fetchCheck.isTampered()) changed.add("fetch");
    if (!xhr?.wrappedOpen || !xhr.wrappedSend || xhrCheck.isTampered()) changed.add("xhr");
    if (!beacon?.wrappedSendBeacon || beaconCheck.isTampered()) changed.add("sendBeacon");
    if (!socket || !safely(() => WebSocket.prototype === socket && socket.send === wrapped))
      changed.add("websocket");
    if (changed.size) nativeDispatchEvent(new NativeCustomEvent("pss:degraded", {
      detail: [...changed].join(","),
    }));
  }
  window.addEventListener("pss:prompt-language", setPromptLanguage);
  window.addEventListener("pss:configure", configure);
  window.addEventListener("input", input, true);
  window.addEventListener("submit", submit, true);
  const timer = setInterval(() => {
    reads.prune();
    pruneFields(Date.now());
    pruneRoots();
    checkCoverage();
  }, 1000);
  window.addEventListener(
    "pss:dispose",
    () => {
      active = false;
      clearInterval(timer);
      reads.clear();
      fields.clear();
      pruneRoots();
      window.removeEventListener("input", input, true);
      window.removeEventListener("submit", submit, true);
      window.removeEventListener("pss:prompt-language", setPromptLanguage);
      window.removeEventListener("pss:configure", configure);
      fetchHandle?.uninstall();
      xhr?.uninstall();
      beacon?.uninstall();
      safely(() => {
        if (socket && original && socket.send === wrapped) socket.send = original;
      });
    },
    { once: true },
  );
}
start();
