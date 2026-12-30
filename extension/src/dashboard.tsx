import { HistoryLosses } from "./history-losses";
import type { NetworkEvent } from "./shared/types";
import { policyKeys, isPolicyKey } from "./shared/storage-reads";
import { ExportReport } from "./export-report";
import { TrackerLabel, TrackerSummary } from "./tracker";
import { PageWindow } from "./activity-list";
import { rulePrefix } from "./shared/policy";
import { activityScope, activityTimeline, outcomes } from "./activity-filter";
import { useLanguage } from "./use-language";
import { t, locale } from "./i18n";
import { Weekly } from "./weekly";
import { RiskOverview } from "./risk";
import { FlowMap } from "./flow-map";
import { SiteReport } from "./site-report";
import { DisplayTools } from "./guide";
import { useOption } from "./preferences";
import { createRoot } from "react-dom/client";
import { useEffect, useMemo, useState } from "react";
import { Policy, DestinationRule, AlertSetting, SiteRulesTools } from "./reports";
import { useHistory, hasMatch } from "./history";
import { Brand, ProjectCredit, Icon, Highlight, ActivityRow } from "./activity";
import { createPopupClient } from "./popup/popup-client";
import "./popup/index.css";
import "./popup/theme.css";

const control =
  "rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium hover:border-teal-600";
const observationLabels = {
  off: "Browser permission is off.",
  waiting: "Listener registered. No eligible metadata received since this worker started observation.",
  received: "This worker received request metadata from a monitored frame. This can be from any site.",
  unavailable: "Permission granted, but the listener is unavailable. Recheck or restart Chrome.",
  unknown: "Could not verify browser observation. Recheck the status.",
  checking: "Checking browser observation…",
};

function BrowserObservation({ calls }: { calls: readonly NetworkEvent[] }) {
  const [enabled, setEnabled] = useState<boolean>();
  const [status, setStatus] = useState<keyof typeof observationLabels>("checking");
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const annotated = calls.filter(e => e.browserObservation).length;
  const matches = calls.filter(hasMatch).length;
  const uninspected = calls.filter(e => e.inspectionStatus !== "inspected_metadata").length;

  useEffect(() => {
    let disposed = false;
    const isCurrent = () => !disposed;
    function refresh() {
      setRevision(value => value + 1);
    }
    async function check() {
      try {
        const grant = await chrome.permissions.contains({ permissions: ["webRequest"] });
        if (!isCurrent()) return;
        setEnabled(grant);
        if (!grant) {
          setStatus("off");
          return;
        }
        const result: unknown = await chrome.runtime.sendMessage({ type: "PSS_OBSERVATION_STATUS" });
        if (isCurrent()) setStatus(result === "waiting" || result === "received" ||
          result === "unavailable" ? result : "unknown");
      } catch {
        if (isCurrent()) setStatus("unknown");
      }
    }
    void check();
    chrome.permissions.onAdded.addListener(refresh);
    chrome.permissions.onRemoved.addListener(refresh);
    window.addEventListener("focus", refresh);
    return () => {
      disposed = true;
      chrome.permissions.onAdded.removeListener(refresh);
      chrome.permissions.onRemoved.removeListener(refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [revision, annotated, calls.length]);

  async function change() {
    const grant: chrome.permissions.Permissions = { permissions: ["webRequest"] };
    setPending(true);
    setFailed(false);
    try {
      if (enabled) await chrome.permissions.remove(grant);
      else await chrome.permissions.request(grant);
      setFailed(await chrome.permissions.contains(grant) === enabled);
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
      setRevision(value => value + 1);
    }
  }
  return <section className="paper space-y-3">
    <h2>{t("Browser observation")}</h2>
    <p>{t("Chrome supplies request URLs for permitted sites. We compare origins, method and timing with page reports. This optional check reads no bodies. The page monitor separately inspects supported request text.")}</p>
    <p role="status">{t(pending ? "Waiting for Chrome…" : observationLabels[status])}</p>
    {status === "waiting" && <p>{t("Permission granted. Chrome may need a full restart before it reports requests. Missing evidence is inconclusive.")}</p>}
    <div className="flex flex-wrap gap-2">
      <button className={control} disabled={pending || enabled === undefined} onClick={() => void change()}>
        {enabled ? t("Disable browser observation") : t("Enable browser observation")}
      </button>
      <button className={control} disabled={pending} onClick={() => {
        setStatus("checking");
        setFailed(false);
        setRevision(value => value + 1);
      }}>{t("Recheck status")}</button>
    </div>
    {failed && <p role="alert">{t("Could not change browser observation.")}</p>}
    <h3>{t("Saved coverage for the selected website filter")}</h3>
    <p>{t("Page matches with browser metadata")} · {annotated} / {matches}</p>
    <p>{t("Uninspected attempts")} · {uninspected} / {calls.length}</p>
    <p>{t("Counts include older activity and reported stops. Missing metadata cannot establish delivery or cancellation.")}</p>
  </section>;
}

export function Dashboard() {
  useLanguage();
  const advanced = useOption("advanced");
  const { history, error } = useHistory();
  const [exporting, setExporting] = useState(false);
  const [weekly, setWeekly] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  const [report, setReport] = useState(location.hash.startsWith("#report"));
  const [site, setSite] = useState("");
  const [filter, setFilter] = useState("All");
  const [api, setApi] = useState("");
  const [outcome, setOutcome] = useState<keyof typeof outcomes | "">("");
  const [destination, setDestination] = useState("");
  function showRequests() {
    if (filter === "All" || filter === "Script reads" || filter === "Form actions")
      setFilter("Requests");
  }
  function clearRequestFilters() {
    setApi("");
    setOutcome("");
    setDestination("");
  }
  const [pending, setPending] = useState(
    /^#(?:tab|report)=\d+$/.test(location.hash),
  );
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    function navigate() {
      setExporting(false);
      setReport(location.hash.startsWith("#report"));
      setFilter("All");
      clearRequestFilters();
      setMissing(false);
      setSite("");
      setPending(/^#(?:tab|report)=\d+$/.test(location.hash));
      resolveTab();
    }
    let version = 0;
    function resolveTab() {
      const current = ++version;
      const id = /^#(?:tab|report)=(\d+)$/.exec(location.hash)?.[1];
      if (!id) return;
      void createPopupClient()
        .getMonitoringState(Number(id))
        .then(
          ({ currentOrigin }) => {
            if (current !== version) return;
            if (currentOrigin) setSite(currentOrigin);
            else setMissing(true);
          },
          () => {
            if (current === version) setMissing(true);
          },
        )
        .finally(() => {
          if (current === version) setPending(false);
        });
    }
    resolveTab();
    window.addEventListener("hashchange", navigate);
    return () => {
      version++;
      window.removeEventListener("hashchange", navigate);
    };
  }, []);
  const [failure, setFailure] = useState(false);
  const [keys, setKeys] = useState<string[]>([]);
  useEffect(() => {
    let version = 0;
    function refresh(changes?: Record<string, chrome.storage.StorageChange>) {
      if (changes && !Object.keys(changes).some(isPolicyKey)) return;
      const request = ++version;
      void policyKeys(chrome.storage.session).then(
        (names) => {
          if (request === version) setKeys(names);
        },
        () => {
          if (request === version) setFailure(true);
        },
      );
    }
    chrome.storage.session.onChanged.addListener(refresh);
    refresh();
    return () => {
      version++;
      chrome.storage.session.onChanged.removeListener(refresh);
    };
  }, []);
  const scope = useMemo(() => {
    if (!history) return;
    const sites = new Set([...history.events, ...history.networkEvents].map(e => e.pageOrigin));
    const fields = history.events.filter(e => !site || e.pageOrigin === site);
    const edits = new Map(fields.map(e => [e.eventId, e]));
    const calls = history.networkEvents.filter(e => !site || e.pageOrigin === site);
    const places = new Map<string, number>();
    const rules = new Set<string>();
    const savedRuleKeys: string[] = [];
    const prefix = rulePrefix(site);
    for (const e of calls) {
      const url = e.destinationOrigin;
      if (!url) continue;
      places.set(url, (places.get(url) ?? 0) + 1);
      if (e.requestApi === "fetch" || e.requestApi === "xhr" || e.requestApi === "sendBeacon")
        rules.add(url);
    }
    for (const key of keys) {
      if (key.startsWith("protection:")) sites.add(key.slice(11));
      if (key.startsWith("fetch-rule:")) sites.add(key.slice(11).split("/").slice(0, 3).join("/"));
      if (site && key.startsWith(prefix)) {
        savedRuleKeys.push(key);
      }
    }
    const saved = savedRuleKeys.map(k => k.slice(prefix.length));
    return { sites: [...sites], fields, edits, calls, rules: [...new Set([...saved, ...rules])], savedRuleKeys,
      places: [...places].sort((a, b) => b[1] - a[1]) };
  }, [history, site, keys]);
  const groups = useMemo(() => activityScope(scope?.fields ?? [], scope?.calls ?? [],
    api, outcome, destination), [scope, api, outcome, destination]);
  const timeline = useMemo(() => activityTimeline(groups, filter), [groups, filter]);
  if (error || !history || !scope || pending)
    return (
      <p className="p-10" role="status">
        {error ? t("Local history unavailable") : t("Loading history…")}
      </p>
    );
  const { sites, fields, edits, calls, places, rules, savedRuleKeys } = scope;
  const pageKey = JSON.stringify([site, filter, destination, api, outcome]);
  function focusFeed() {
    document.getElementById("activity-feed")?.focus();
  }
  function choose(value: string) {
    if (value !== site)
      window.history.replaceState(
        null,
        "",
        location.pathname + (report ? "#report" : ""),
      );
    setSite(value);
    setFilter("All");
    clearRequestFilters();
    setMissing(false);
  }
  function switchView(next: boolean) {
    setWeekly(false);
    setMapOpen(false);
    choose(site);
    setReport(next);
    const tab = location.hash.split("=")[1];
    window.history.replaceState(
      null,
      "",
      location.pathname +
        (next ? "#report" : tab ? "#tab" : "") +
        (tab ? "=" + tab : ""),
    );
    window.scrollTo(0, 0);
  }
  if (exporting)
    return (
      <ExportReport
        site={site}
        filter={filter}
        destination={destination}
        events={timeline}
        refinements={[api, outcome && outcomes[outcome]].filter(Boolean)}
        retentionMs={history.retentionMs}
        close={() => {
          setExporting(false);
        }}
      />
    );
  function update(message: unknown) {
    void chrome.runtime.sendMessage<unknown, unknown>(message).then(
      (v) => {
        setFailure(
          v !== true &&
            !(typeof v === "object" && v && "ok" in v && v.ok === true),
        );
      },
      () => {
        setFailure(true);
      },
    );
  }

  return (
    <>
      {!report && <button className="skip-feed" onClick={focusFeed}>{t("Skip to activity")}</button>}
      <header className="top">
        <div className="shell">
          <Brand />
          <DisplayTools />
          <span className="privacy">
            <Icon name="lock" size={16} />
            {t("Session only")}
          </span>
        </div>
      </header>
      <main className="shell dashboard">
        {advanced.failed && (
          <p role="alert">{t("Could not save the report view.")}</p>
        )}
        <div className="page-title">
          <h1>
            {report
              ? t("Website privacy report")
              : t("Where is my data going?")}
          </h1>
          <div className="tools">
            <label className="website">
              <Icon name="globe" />
              <select
                aria-label={t("Website")}
                value={site}
                onChange={(e) => {
                  choose(e.target.value);
                }}
              >
                <option value="">{t("All websites")}</option>
                {Array.from(new Set([...sites, ...(site ? [site] : [])])).map(
                  (s) => (
                    <option value={s} key={s}>
                      {s}
                    </option>
                  ),
                )}
              </select>
            </label>
            {report && site && (
              <button
                className="primary"
                onClick={() => {
                  window.print();
                }}
              >
                <Icon name="export" />
                {t("Print / Save PDF")}
              </button>
            )}
            <button
              className="primary"
              onClick={() => {
                setExporting(true);
              }}
            >
              <Icon name="export" size={17} />
              {t("Save report")}
            </button>
          </div>
        </div>
        <div className="display-bar">
          <div className="view-actions">
            <button
              className="report-link flex items-center gap-2"
              onClick={() => {
                switchView(!report);
              }}
            >
              <Icon name={report ? "list" : "shield"} />
              {report ? t("View activity") : t("Website reports")}
            </button>
            <button
              className="report-link flex items-center gap-2"
              aria-expanded={mapOpen}
              onClick={() => {
                setWeekly(false);
                setMapOpen(!mapOpen);
              }}
            >
              <Icon name="send" />
              {mapOpen ? t("Hide map") : t("Data flow map")}
            </button>
            {!report && (
              <button
                className="report-link flex items-center gap-2"
                aria-expanded={weekly}
                onClick={() => {
                  setMapOpen(false);
                  setWeekly(!weekly);
                }}
              >
                <Icon name="list" />
                {weekly ? t("Hide summary") : t("Weekly summary")}
              </button>
            )}
            {!report && (
              <div
                className="view-switch"
                role="group"
                aria-label={t("Report view")}
              >
                {[t("Simple"), t("Advanced")].map((v, i) => (
                  <button
                    key={v}
                    aria-pressed={advanced.enabled === (i === 1)}
                    onClick={() => {
                      advanced.save(i === 1);
                    }}
                  >
                    {v}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
        {missing && (
          <p role="status">
            {t("We could not find the original tab. Showing all websites.")}
          </p>
        )}
        {mapOpen && <FlowMap calls={calls} key={site} />}
        {report ? (
          <SiteReport
            site={site}
            sites={sites}
            history={history}
            choose={choose}
            activity={() => {
              switchView(false);
            }}
          />
        ) : (
          <>
            {weekly && (
              <Weekly
                calls={calls}
                fields={fields}
                retentionMs={history.retentionMs}
                enableWeek={() => {
                  update({ type: "PSS_RETENTION", hours: 168 });
                }}
                failed={failure}
              />
            )}
            <Highlight calls={calls} fields={fields.length} />
            <RiskOverview
              calls={calls}
              selected={filter}
              onSelect={(name) => {
                setFilter(name);
                clearRequestFilters();
                focusFeed();
              }}
            />
            <div className="workspace">
              <section className="paper feed" id="activity-feed" tabIndex={-1} aria-labelledby="feed-title">
                <div className="section-title">
                  <h2 id="feed-title">{t("Live activity")}</h2>
                  <span className="live">
                    <i />
                    {t("Newest first")}
                  </span>
                </div>
                <div className="filters" role="group" aria-label={t("Activity type")}>
                  {Object.entries(groups).map(([key, items]) => (
                    <button
                      key={key}
                      aria-pressed={filter === key}
                      onClick={() => {
                        setFilter(key);
                        if (key === "All" || key === "Form actions" || key === "Script reads") clearRequestFilters();
                      }}
                    >
                      {t(key)} <span>{items.length}</span>
                    </button>
                  ))}
                </div>
                <div className="request-filters">
                  <label>{t("Request API")}
                    <select value={api} onChange={e => {
                      setApi(e.target.value);
                      showRequests();
                    }}>
                      <option value="">{t("Any API")}</option>
                      {["fetch", "xhr", "sendBeacon", "websocket"].map(value =>
                        <option key={value} value={value}>{value}</option>)}
                    </select>
                  </label>
                  <label>{t("Request outcome")}
                    <select value={outcome} onChange={e => {
                      const value = e.target.value;
                      setOutcome(Object.hasOwn(outcomes, value) ? value as keyof typeof outcomes : "");
                      showRequests();
                    }}>
                      <option value="">{t("Any outcome")}</option>
                      {Object.entries(outcomes).map(([key, label]) =>
                        <option key={key} value={key}>{t(label)}</option>)}
                    </select>
                  </label>
                  <button disabled={!api && !outcome && !destination && filter === "All"} onClick={() => {
                    clearRequestFilters();
                    setFilter("All");
                  }}>{t("Reset filters")}</button>
                </div>
                {!Object.hasOwn(groups, filter) && (
                  <button
                    className="clear-filter"
                    onClick={() => {
                      setFilter(api || outcome || destination ? "Requests" : "All");
                    }}
                  >
                    {t("Showing")} {t(filter)} {t("× Clear priority")}
                  </button>
                )}
                {filter === "Protection decisions" && (
                  <p className="px-4 py-2" role="status">
                    {t("Page-reported allows and stops. History cannot tell whether a prompt or a rule led to a decision, or confirm delivery.")}
                  </p>
                )}
                {filter === "Known trackers" && (
                  <TrackerSummary calls={groups.Requests} />
                )}
                {filter === "Script reads" && (
                  <div className="read-guide">
                    <Icon name="search" />
                    <div>
                      <b>{t("What did the script read?")}</b>
                      <p>
                        {t(
                          "We show the first reported read after a recent edit. A website may check your entry for mistakes. A read alone does not show that data was sent.",
                        )}
                      </p>
                    </div>
                  </div>
                )}
                {destination && (
                  <button
                    className="clear-filter"
                    onClick={() => {
                      setDestination("");
                    }}
                  >
                    {t("Showing")} {destination} {t("× Clear filter")}
                  </button>
                )}
                <PageWindow resetKey={pageKey} items={timeline} label={t("Activity page")} counts>
                  {page => (
                    <div className="rows">
                      {page.map((e, index) => {
                        const previous = page[index - 1];
                        const day = new Date(e.timestamp);
                        const showDay =
                          !previous ||
                          new Date(previous.timestamp).toDateString() !==
                            day.toDateString();
                        return (
                          <div key={("requestApi" in e ? "n" : "f") + e.eventId} className="moment">
                            {showDay && (
                              <h3 className="day">
                                {day.toLocaleDateString(locale(), {
                                  weekday: "long",
                                  month: "short",
                                  day: "numeric",
                                  year: "numeric",
                                })}
                              </h3>
                            )}
                            <ActivityRow advanced={advanced.enabled} event={e} edits={edits} />
                          </div>
                        );
                      })}
                      {timeline.length === 0 && (
                        <div className="empty">
                          <Icon name="list" size={28} />
                          <b>{t("No activity in this view")}</b>
                          <p>
                            {filter === "All" && !api && !outcome && !destination
                              ? t(
                                  "Turn on monitoring in the extension and use a form.",
                                )
                              : t("Reset filters to see other activity.")}
                          </p>
                        </div>
                      )}
                    </div>
                  )}
                </PageWindow>
                <p className="foot">
                  {t("Select a row to see what happened. Times are local.")}{" "}
                  <HistoryLosses history={history} />
                </p>
              </section>
              <aside>
                <section className="paper">
                  <h2>{t("Request destinations")}</h2>
                  <p>
                    {t(
                      "Select an address to see its requests. A request may contain no form data.",
                    )}
                  </p>
                  {!places.length && (
                    <p className="empty">{t("No known destination yet.")}</p>
                  )}
                  <PageWindow key={site} items={places} size={12} label={t("Destination page")}>
                    {page => (
                      <div className="places">
                        {page.map(([url, n]) => (
                          <button
                            key={url}
                            title={url}
                            aria-pressed={destination === url}
                            onClick={() => {
                              setDestination(destination === url ? "" : url);
                              showRequests();
                            }}
                          >
                            <Icon name="globe" size={17} />
                            <b>
                              {url}
                              <TrackerLabel origin={url} />
                            </b>
                            <span>{n}</span>
                            <span className="bar">
                              <i
                                style={{
                                  width:
                                    ((100 * n) / calls.length).toString() + "%",
                                }}
                              />
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </PageWindow>
                  {calls.some((e) => !e.destinationOrigin) && (
                    <p>
                      {t("Unknown address ·")}{" "}
                      {calls.filter((e) => !e.destinationOrigin).length}
                    </p>
                  )}
                </section>
                <details className="paper api-summary">
                  <summary className="cursor-pointer font-semibold">{t("Checks by API")}</summary>
                  <p>{t("Saved attempts, matches and unverified outcomes for the selected site scope. Missing reports cannot be counted.")}</p>
                  <table aria-label={t("Checks by API")}>
                    <thead>
                      <tr>
                        <th scope="col">{t("Request API")}</th>
                        <th scope="col">{t("Requests")}</th>
                        <th scope="col">{t("Matches")}</th>
                        <th scope="col">{t("Unverified")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(["fetch", "xhr", "sendBeacon", "websocket"] as const).map((api) => {
                        const rows = calls.filter((call) => call.requestApi === api);
                        return (
                          <tr key={api}>
                            <th scope="row">{api}</th>
                            <td>{rows.length}</td>
                            <td>{rows.filter(hasMatch).length}</td>
                            <td>{rows.filter(row => !row.evidence || row.evidence.action === "unverified").length}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </details>
                <section className="paper">
                  <h2>{t("How to read this")}</h2>
                  {[
                    [
                      "edit",
                      t("Form action"),
                      t(
                        "A field was used. This alone does not mean data was sent.",
                      ),
                    ],
                    [
                      "send",
                      t("Request"),
                      t(
                        "A site tried to contact an address. We cannot tell if anything arrived.",
                      ),
                    ],
                    [
                      "match",
                      t("Match"),
                      t(
                        "A request included data like an email you just entered.",
                      ),
                    ],
                    [
                      "stop",
                      t("Reported stops"),
                      t(
                        "The page says it stopped the request. We cannot check this ourselves.",
                      ),
                    ],
                  ].map(([icon, name, text]) => (
                    <div key={name} className="legend">
                      <Icon name={icon as "edit" | "send" | "match" | "stop"} />
                      <div>
                        <b>{name}</b>
                        <p>{text}</p>
                      </div>
                    </div>
                  ))}
                </section>
              </aside>
            </div>
            <section className="paper">
              <h2>{t("Privacy alerts")}</h2>
              <AlertSetting />
            </section>
            <section className="paper">
              <h2>{t("Site settings")}</h2>
              {!site && (
                <p>
                  {t(
                    "Choose one website at the top to change how we check its requests.",
                  )}
                </p>
              )}
              {site && (
                <div key={site} className="space-y-3 mt-4">
                  <Policy origin={site} />
                  <p className="my-2">
                    {t(
                      "Choose what to do for each address. These rules work only in Warn and Strict modes.",
                    )}
                  </p>
                  <SiteRulesTools origin={site} savedRuleKeys={savedRuleKeys} />
                  <PageWindow items={rules} size={12} label={t("Rule page")}>
                    {page => page.map(d => <DestinationRule key={d} origin={site} destination={d} />)}
                  </PageWindow>
                </div>
              )}
            </section>{" "}
            <BrowserObservation calls={calls} />
            <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
              <h2 className="text-lg font-semibold">{t("Your history")}</h2>
              <p>
                {t(
                  "History ends at browser restart or extension reload. Older records expire on access. Exports default to daily totals. Detailed files can identify sites and times and remain after clearing history.",
                )}
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <label>
                  {t("Keep history")}{" "}
                  <select
                    className={control}
                    value={history.retentionMs / 3600000}
                    onChange={(e) => {
                      update({
                        type: "PSS_RETENTION",
                        hours: Number(e.target.value),
                      });
                    }}
                  >
                    {[1, 6, 24, 168].map((n) => (
                      <option value={n} key={n}>
                        {n === 168 ? t("7 days") : String(n) + t(" h")}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  className={control + " text-red-800"}
                  onClick={() => {
                    if (
                      confirm(
                        t("Delete all history for ") +
                          (site || t("all websites")) +
                          "?",
                      )
                    )
                      update({
                        type: "CLEAR_MONITORING_HISTORY",
                        ...(site
                          ? { scope: "origin", pageOrigin: site }
                          : { scope: "all" }),
                      });
                  }}
                >
                  {site ? t("Clear site history") : t("Clear all history")}
                </button>
                {failure && (
                  <p role="alert">
                    {t("Could not save the change. Try again.")}
                  </p>
                )}
              </div>
            </section>
          </>
        )}{" "}
      </main>
      <ProjectCredit />
    </>
  );
}
const root = document.getElementById("root");
if (root) createRoot(root).render(<Dashboard />);
