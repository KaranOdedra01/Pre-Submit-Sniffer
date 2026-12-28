import { coverageApis } from "../shared/coverage";
import { languageOf, type Language } from "../shared/language";
import { createPrivacyAlerts } from "./privacy-alert";
import { isContentNetworkAttempt } from "../shared/validation";
import {
  isMode,
  plausibleReport,
  policyKey,
  rulePrefix,
  isRule,
  type Rule,
  type Mode,
} from "../shared/policy";

export function connectNetwork(findEdit: (category: string) => string | null | undefined) {
  const alerts = createPrivacyAlerts();
  const key = policyKey(location.origin);
  const controller = new AbortController();
  const { signal } = controller;
  const rules = new Map<string, Rule>();
  const prefix = rulePrefix(location.origin);
  function syncRule(k: string, v: unknown) {
    if (!k.startsWith(prefix)) return;
    const destination = k.slice(prefix.length);
    if (isRule(v)) rules.set(destination, v);
    else rules.delete(destination);
  }
  let lang: Language = "en";
  let mode: Mode = "monitor";
  let health = "Starting";
  let sequence = 0;
  let pending = 0;
  let degraded = false;
  let affected = "";
  let lastOmission = -Infinity;
  let omitted = 0;
  let omissionTimer: ReturnType<typeof setTimeout> | undefined;
  function omit(now: number) {
    lastOmission = now;
    if (!degraded) health = "Queue full, attempts omitted";
    omitted = Math.min(omitted + 1, 1_000_000);
    if (omissionTimer !== undefined) return;
    omissionTimer = setTimeout(() => {
      omissionTimer = undefined;
      const count = omitted;
      omitted = 0;
      if (!signal.aborted && chrome.runtime.id)
        void chrome.runtime.sendMessage({ type: "PSS_OMITTED", count }).catch(() => undefined);
    }, 250);
  }
  // A synchronous warning can outlive the candidate window. Keep only isolated
  // edit references for this call stack, never a field value or a page-supplied ID.
  let warning: { sequence: number; edits: Map<string, string | null | undefined> } | undefined;
  window.addEventListener("pss:warning", (e) => {
    const sequence: unknown = (e as CustomEvent<unknown>).detail;
    if (!configured || mode !== "warn" || typeof sequence !== "number" ||
        !Number.isSafeInteger(sequence) || warning) return;
    warning = { sequence, edits: new Map(["email", "phone", "card"].map(k => [k, findEdit(k)])) };
    queueMicrotask(() => { warning = undefined; });
  }, { signal });
  function configure(value: unknown) {
    mode = isMode(value) ? value : "monitor";
    if (mode === "warn")
      window.dispatchEvent(
        new CustomEvent("pss:prompt-language", { detail: lang }),
      );
    return !window.dispatchEvent(
      new CustomEvent("pss:configure", { detail: mode, cancelable: true }),
    );
  }
  let started = false;
  let revision = 0;
  let configured = false;
  const isConfigured = () => configured && !signal.aborted;
  const recentSequences = new Set<number>();
  let windowStart = performance.now();
  let attempts = 0;
  async function refresh() {
    const request = ++revision;
    try {
      const prefs: unknown = await chrome.runtime.sendMessage({ type: "PSS_PREFERENCES" });
      if (signal.aborted || request !== revision) return;
      if (!prefs || typeof prefs !== "object" || Array.isArray(prefs))
        throw new Error("Settings unavailable");
      const settings = prefs as Record<string, unknown>;
      lang = languageOf(settings["ui-language"]);
      rules.clear();
      for (const [k, v] of Object.entries(settings)) syncRule(k, v);
      for (const k of ["ui-language", "ui-dark", "ui-large", "ui-muteAlerts"])
        alerts.configure(k, settings[k]);
      const ready = configure(settings[key]);
      configured = ready;
      if (!ready || health === "Starting" || health === "Unavailable")
        health = ready ? "Page hooks reported ready" : "Unavailable";
    } catch {
      if (signal.aborted || request !== revision) return;
      rules.clear();
      configured = false;
      health = "Unavailable";
    }
  }
  function status(
    message: unknown,
    sender: chrome.runtime.MessageSender,
    reply: (value: string) => void,
  ) {
    if (sender.id !== chrome.runtime.id || sender.tab) return;
    if (message === "PSS_HEALTH") {
      if (
        configured &&
        !degraded &&
        pending < 16 &&
        health === "Queue full, attempts omitted" &&
        performance.now() - lastOmission >= 10000
      ) {
        health = "Page hooks reported ready";
      }
      reply(health === "Coverage reduced" && affected ? health + ":" + affected : health);
    }
    if (message === "PSS_REFRESH" && started) void refresh();
  }
  chrome.runtime.onMessage.addListener(status);
  window.addEventListener(
    "pss:live",
    (e) => {
      try {
        if (configured && chrome.runtime.id && (e as CustomEvent<unknown>).detail === mode)
          e.preventDefault();
      } catch {
        /* Context invalidated. */
      }
    },
    { signal },
  );
  for (const rule of ["allow", "cancel"]) {
    window.addEventListener(
      "pss:" + rule,
      (e) => {
        const dest: unknown = (e as CustomEvent<unknown>).detail;
        if (
          mode !== "monitor" &&
          typeof dest === "string" &&
          rules.get(dest) === rule
        )
          e.preventDefault();
      },
      { signal },
    );
  }
  window.addEventListener("pss:dispose", () => {
    if (!configured) return;
    configured = false;
    health = "Unavailable";
  }, { signal });
  window.addEventListener(
    "pss:degraded",
    (event) => {
      if (!started) return;
      affected = coverageApis((event as CustomEvent<unknown>).detail) || affected;
      degraded = true;
      health = "Coverage reduced";
    },
    { signal },
  );
  window.addEventListener(
    "pss:attempt",
    (e) => {
      try {
        const raw: unknown = (e as CustomEvent<unknown>).detail;
        if (!configured || typeof raw !== "string" || raw.length > 1800) return;
        const now = performance.now();
        if (now - windowStart >= 10000) {
          windowStart = now;
          attempts = 0;
        }
        // Once saturated, avoid parsing more page telemetry until capacity returns.
        const a: unknown = JSON.parse(raw);
        if (!isContentNetworkAttempt(a)) return;
        if (recentSequences.has(a.sequence) ||
            !plausibleReport(a, mode, rules.get(a.destinationOrigin ?? ""))) return;
        const evidence = a.evidence;
        if (!evidence || evidence.editIds !== undefined) return;
        // Reserve the last four outstanding slots and twelve window slots for
        // field matches. Matching reports still require a recent isolated edit.
        const snapshot = warning?.sequence === a.sequence && mode === "warn" &&
          (evidence.action === "allowed" || evidence.action === "cancelled")
          ? warning.edits : undefined;
        if (snapshot) warning = undefined;
        const categories = evidence.categories ??
          (evidence.category === "none" ? [] : [evidence.category]);
        const editIds: (string | null)[] = [];
        for (const category of categories) {
          const id = snapshot ? snapshot.get(category) : findEdit(category);
          if (id === undefined) return;
          editIds.push(id);
        }
        const correlated = categories.length ? { ...evidence, categories, editIds } : evidence;
        if (recentSequences.size >= 128) {
          const oldest = recentSequences.values().next().value;
          if (oldest !== undefined) recentSequences.delete(oldest);
        }
        recentSequences.add(a.sequence);
        if (pending >= 20 || attempts >= 120 ||
            (evidence.category === "none" && (pending >= 16 || attempts >= 108))) {
          omit(now);
          return;
        }
        attempts++;
        pending++;
        void (async () => {
          try {
            const ok = await chrome.runtime.sendMessage<unknown, unknown>({
              type: "PSS_RECORD",
              attempt: { ...a, evidence: correlated, sequence: ++sequence },
            });
            if (!isConfigured() || !chrome.runtime.id) return;
            if (ok !== true) {
              if (!degraded) health = "Recording unavailable";
              return;
            }
            if (!degraded && now - lastOmission >= 10000) health = "Page hooks reported ready";
            try {
              alerts.show(a);
            } catch {
              alerts.clear();
            }
          } catch {
            if (!degraded && isConfigured()) health = "Recording unavailable";
          } finally {
            pending--;
          }
        })();
      } catch {
        /* Ignore malformed page messages. */
      }
    },
    { signal },
  );
  void (async () => {
    try {
      const ok: unknown = await chrome.runtime.sendMessage({
        type: "PSS_START",
      });
      if (ok !== true) {
        health = "Unavailable";
        return;
      }
      if (signal.aborted) {
        window.dispatchEvent(new Event("pss:dispose"));
        return;
      }
      started = true;
      await refresh();
    } catch {
      health = "Unavailable";
    }
  })();
  return () => {
    clearTimeout(omissionTimer);
    controller.abort();
    alerts.clear();
    window.dispatchEvent(new Event("pss:dispose"));
    if (!chrome.runtime.id) return;
    chrome.runtime.onMessage.removeListener(status);
  };
}
