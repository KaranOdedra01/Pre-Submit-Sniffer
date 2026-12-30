import { coverageApis } from "./shared/coverage";
import { watchSetting } from "./shared/storage-reads";
import { toNetworkDestinationOrigin } from "./security/redaction";
import { RECOVERY_KEY } from "./storage/monitoring-store";
import { TrackerLabel } from "./tracker";
import { t } from "./i18n";
import { RiskIndicator } from "./risk";
import { useOption } from "./preferences";
import { Icon } from "./activity";
import { useEffect, useState } from "react";
import { useHistory, outcome, headline, hasMatch, address } from "./history";
import {
  modes,
  policyKey,
  isRule,
  ruleKey,
  isMode,
  type Mode,
  type Rule,
} from "./shared/policy";

export function Policy({ origin }: { origin: string }) {
  const [mode, setMode] = useState<Mode>("monitor");
  const [error, setError] = useState(false);
  const key = policyKey(origin);
  useEffect(() => {
    return watchSetting(
      key,
      (v) => {
        setMode(isMode(v) ? v : "monitor");
      },
      () => {
        setError(true);
      },
    );
  }, [key]);
  return (
    <div className="site-mode space-y-2">
      <label className="flex items-center justify-between gap-4 font-semibold">
        {t("Site mode")}
        <select
          className="rounded border border-slate-300 bg-white p-1 text-slate-800"
          value={mode}
          onChange={(e) => {
            const next = e.target.value;
            if (isMode(next))
              void (
                next === "monitor"
                  ? chrome.storage.session.remove(key)
                  : chrome.storage.session.set({ [key]: next })
              ).catch(() => {
                setError(true);
              });
          }}
        >
          {modes.map((m, i) => (
            <option key={m} value={m}>
              {[t("Monitor"), t("Warn"), t("Strict")][i]}
            </option>
          ))}
        </select>
      </label>
      {error && <p>{t("Could not sync this setting.")}</p>}
      <p>
        {mode === "monitor"
          ? t("Monitor observes only. Saved rules are inactive.")
          : mode === "warn"
            ? t("Warn asks once per supported match unless a saved rule decides. Dismissing stops that call.")
            : t(
                "Strict tries to stop supported matches. An allow rule overrides Strict. Some features may stop working.",
              )}{" "}
        {t("Applies to supported pre-submit fetch, XHR and sendBeacon calls. WebSocket messages are observation only.")}
      </p>
    </div>
  );
}
export function DestinationRule({
  origin,
  destination,
}: {
  origin: string;
  destination: string;
}) {
  const key = ruleKey(origin, destination);
  const [rule, setRule] = useState("default");
  const [error, setError] = useState(false);
  useEffect(() => {
    return watchSetting(
      key,
      (v) => {
        setRule(isRule(v) ? v : "default");
      },
      () => {
        setError(true);
      },
    );
  }, [key]);
  return (
    <label className="flex flex-wrap justify-between gap-2 break-all py-1">
      {destination}
      <select
        aria-label={t("Rule for ") + destination}
        className="rounded border bg-white p-1"
        value={rule}
        onChange={(e) => {
          const next = e.target.value;
          void (
            isRule(next)
              ? chrome.storage.session.set({ [key]: next })
              : chrome.storage.session.remove(key)
          ).catch(() => {
            setError(true);
          });
        }}
      >
        <option value="default">{t("Follow site mode")}</option>
        <option value="allow">{t("Always allow a match")}</option>
        <option value="cancel">{t("Stop a match")}</option>
      </select>
      {error && t("Rule unavailable")}
    </label>
  );
}
export function SiteRulesTools({
  origin,
  savedRuleKeys,
}: {
  origin: string;
  savedRuleKeys: readonly string[];
}) {
  const [address, setAddress] = useState("");
  const [action, setAction] = useState<Rule>("cancel");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [resetKeys, setResetKeys] = useState<string[]>([]);
  const normalized = toNetworkDestinationOrigin(address.trim());
  async function addRule(event: React.SyntheticEvent) {
    event.preventDefault();
    if (saving) return;
    setNotice("");
    if (!normalized) {
      setError("Enter a valid HTTP or HTTPS address.");
      return;
    }
    if (!/^https?:/.test(normalized)) {
      setError("WebSocket rules cannot stop messages. Use an HTTP or HTTPS origin.");
      return;
    }
    const key = ruleKey(origin, normalized);
    setError(null);
    setSaving(true);
    try {
      const current = await chrome.storage.session.get(key);
      if (Object.hasOwn(current, key)) {
        setError(current[key] === action ? "This rule is already saved." :
          "A different rule exists. Change it in the saved list below.");
        return;
      }
      await chrome.storage.session.set({ [key]: action });
      setAddress("");
      setNotice("Rule saved.");
    } catch {
      setError("Rule unavailable");
    } finally {
      setSaving(false);
    }
  }
  function resetAll() {
    if (!savedRuleKeys.length) return;
    setError(null);
    setNotice("");
    if (!confirming) {
      setResetKeys([...savedRuleKeys]);
      return;
    }
    setResetKeys([]);
    void chrome.storage.session.remove(resetKeys).then(
      () => { setNotice("Site rules reset. Site mode is unchanged."); },
      () => { setError("Rule unavailable"); },
    );
  }
  const confirming = resetKeys.length > 0 && resetKeys.length === savedRuleKeys.length &&
    resetKeys.every((key, i) => key === savedRuleKeys[i]);
  return (
    <div className="space-y-2 pt-2">
      <p>{t("Saved overrides first")} · {savedRuleKeys.length}</p>
      <form className="flex flex-wrap items-center gap-2" onSubmit={e => { void addRule(e); }}>
        <input
          disabled={saving}
          type="text"
          className="min-w-48 flex-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-sm"
          placeholder="https://api.example"
          aria-label={t("Destination address")}
          value={address}
          onChange={(e) => {
            setAddress(e.target.value);
            setError(null);
            setNotice("");
            setResetKeys([]);
          }}
        />
        <select
          aria-label={t("New rule action")}
          disabled={saving}
          className="rounded border border-slate-300 bg-white p-1 text-sm"
          value={action}
          onChange={(e) => {
            if (isRule(e.target.value)) setAction(e.target.value);
            setError(null);
            setNotice("");
            setResetKeys([]);
          }}
        >
          <option value="cancel">{t("Stop a match")}</option>
          <option value="allow">{t("Always allow a match")}</option>
        </select>
        <button
          type="submit"
          disabled={saving}
          className="rounded border border-slate-300 bg-white px-3 py-1 text-sm font-medium hover:border-teal-600"
        >
          {t("Add rule")}
        </button>
        {savedRuleKeys.length > 0 && (
          <button
            type="button"
            onClick={resetAll}
            className="rounded border border-slate-300 bg-white px-3 py-1 text-sm font-medium text-red-800 hover:border-red-400"
          >
            {confirming ? t("Confirm reset") : t("Reset site rules")}
          </button>
        )}
        {confirming && <button type="button" onClick={() => { setResetKeys([]); }}>{t("Cancel")}</button>}
      </form>
      {normalized && /^https?:/.test(normalized) &&
        <p className="break-all">{t("Rule covers this entire origin")} · {normalized}</p>}
      {notice && <p role="status">{t(notice)}</p>}
      {error && <p role="alert">{t(error)}</p>}
    </div>
  );
}
export function AlertSetting() {
  const muted = useOption("muteAlerts");
  return (
    <div className="alert-setting">
      <label>
        <input
          type="checkbox"
          disabled={!muted.ready}
          checked={!muted.enabled}
          onChange={(event) => {
            muted.save(!event.target.checked);
          }}
        />{" "}
        {t("Show privacy alerts")}
      </label>
      <p>
        {muted.enabled
          ? t("Alerts are off. Monitoring settings stay the same.")
          : t(
              "Show a message on monitored pages when form data matches a request.",
            )}
      </p>
      {muted.failed && (
        <p role="alert">{t("Could not save alert settings.")}</p>
      )}
    </div>
  );
}
const requestHealth = {
  "Page hooks reported ready": "Checking requests on supported APIs",
  "Coverage reduced": "Some request checks stopped. Reload the page and check again.",
  "Starting": "Starting checks...",
  "Queue full, attempts omitted": "High traffic. Some attempts were omitted. Check again when activity slows.",
  "Recording unavailable": "Recording failed. Check local history and retry monitoring.",
  "Unavailable": "No response from request checks. Reload the page and check again.",
};

export function SitePanel({
  data,
  origin,
  tabId,
  active,
}: {
  active: boolean;
  data: ReturnType<typeof useHistory>;
  origin: string | null;
  tabId: number | null;
}) {
  const { history, error } = data;
  const [recovered, setRecovered] = useState(false);
  useEffect(() => {
    if (typeof chrome === "undefined" || !("storage" in chrome)) return;
    return watchSetting(RECOVERY_KEY, (v) => { setRecovered(v === true); }, () => undefined);
  }, []);
  const [affected, setAffected] = useState("");
  const [health, setHealth] = useState<keyof typeof requestHealth>("Starting");
  useEffect(() => {
    if (
      !active || tabId === null ||
      origin === null ||
      typeof chrome === "undefined" ||
      !("tabs" in chrome) ||
      typeof chrome.tabs.sendMessage !== "function"
    ) {
      setHealth("Unavailable");
      return;
    }
    let generation = 0;
    let pending = false;
    setHealth("Starting");
    function check(id: number) {
      if (pending) setHealth("Unavailable");
      pending = true;
      const request = ++generation;
      void chrome.tabs
        .sendMessage<string, unknown>(id, "PSS_HEALTH", { frameId: 0 })
        .then(
          (v) => {
            if (request !== generation) return;
            pending = false;
            const prefix = "Coverage reduced:";
            const list = typeof v === "string" && v.startsWith(prefix)
              ? coverageApis(v.slice(prefix.length)) : "";
            setAffected(list);
            if (list) {
              setHealth("Coverage reduced");
              return;
            }
            setHealth(typeof v === "string" && Object.hasOwn(requestHealth, v)
              ? v as keyof typeof requestHealth : "Unavailable");
          },
          () => {
            if (request !== generation) return;
            pending = false;
            setHealth("Unavailable");
          },
        );
    }
    check(tabId);
    const timer = setInterval(() => {
      check(tabId);
    }, 1500);
    return () => {
      generation++;
      clearInterval(timer);
    };
  }, [active, tabId, origin]);
  const attempts =
    history?.networkEvents.filter((e) => e.pageOrigin === origin) ?? [];
  const reads =
    history?.events.filter(
      (e) => e.pageOrigin === origin && e.eventType === "script_read",
    ).length ?? 0;
  const match = attempts
    .filter(hasMatch)
    .sort((a, b) => b.timestamp - a.timestamp)[0];
  const ready = health === "Page hooks reported ready";
  return (
    <section className="site-panel">
      {recovered && history && !history.globalEnabled && (
        <p role="alert">{t("Monitoring paused for review. Earlier activity, site rules and individual pauses may have been cleared. Check site access before resuming.")}</p>
      )}

      {active && <p className="network-health">
        <i className={ready ? "ok" : ""} />
        {t(requestHealth[health])}
        {health === "Coverage reduced" && affected && (
          <strong> {affected.split(",").map(api =>
            api === "xhr" ? "XHR" : api === "websocket" ? "WebSocket" : api
          ).join(", ")}</strong>
        )}
      </p>}
      {history && origin && (
        <div className="site-counts">
          <span><strong>{attempts.length}</strong>{t("Requests")}</span>
          <span><strong>{attempts.filter(hasMatch).length}</strong>{t("Matches")}</span>
          <span><strong>{attempts.filter(e => e.evidence?.action === "cancelled").length}</strong>{t("Reported stops")}</span>
        </div>
      )}
      <a
        className="primary"
        href={
          "dashboard.html" +
          (origin && tabId !== null ? "#tab=" + String(tabId) : "")
        }
        target="_blank"
        rel="noreferrer"
      >
        {t("Open dashboard")} <Icon name="arrow" />
      </a>
      <a
        className="report-link flex items-center justify-center gap-2 py-2"
        href={
          "dashboard.html#report" +
          (origin && tabId !== null ? "=" + String(tabId) : "")
        }
        target="_blank"
        rel="noreferrer"
      >
        <Icon name="shield" />
        {t("Website privacy report")}
      </a>
      {history && origin && <Policy key={origin} origin={origin} />}
      {error ? (
        <p>{t("History unavailable")}</p>
      ) : (
        history &&
        origin && (reads > 0 || attempts.length > 0) && (
          <div className="mini">
            {reads > 0 && (
              <p className="mb-2">
                {t("Reported script reads ·")} {reads}
                {t(". A read alone does not mean data was sent.")}
              </p>
            )}
            <b>
              {match
                ? headline(match)
                : attempts.length
                  ? t("No match in the data we could check")
                  : t("No saved requests yet")}
            </b>
            {match && <TrackerLabel origin={match.destinationOrigin} explain />}
            {match && <RiskIndicator event={match} />}
            {match && (
              <p>
                {t("Before submit →")} <b>{address(match.destinationOrigin)}</b>{" "}
                &middot; {outcome(match)}
              </p>
            )}
          </div>
        )
      )}
      {history && history.networkEvents.some(hasMatch) && (
        <p className="badge-help">
          {t(
            "The toolbar counts saved matches on all sites, including reported stops.",
          )}
        </p>
      )}
    </section>
  );
}
