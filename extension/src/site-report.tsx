import { compareRequests } from "./request-comparison";
import { ComparisonPanel } from "./comparison-panel";
import { TrackerLabel, TrackerSummary } from "./tracker";
import { t, locale, language } from "./i18n";
import { RiskOverview } from "./risk";
import { Icon } from "./activity";
import { category, hasMatch } from "./history";
import type { NetworkEvent, PersistedMonitoringState } from "./shared/types";

function counts(calls: NetworkEvent[]) {
  const outcomes = { observed: 0, allowed: 0, cancelled: 0, unverified: 0 };
  const categories = new Map<string, number>();
  for (const call of calls) {
    outcomes[call.evidence?.action ?? "unverified"]++;
    const name = category(call);
    categories.set(name, (categories.get(name) ?? 0) + 1);
  }
  return { outcomes, categories };
}

function summarizeSite(history: PersistedMonitoringState, site: string) {
  const fields = history.events.filter((e) => e.pageOrigin === site);
  const calls = history.networkEvents.filter((e) => e.pageOrigin === site);
  const matches = calls.filter(
    (e) => hasMatch(e) && e.evidence?.timing === "before",
  );
  const times = [...fields, ...calls].map((e) => e.timestamp);
  const routes = new Map<string | null, NetworkEvent[]>();
  for (const call of matches) {
    const group = routes.get(call.destinationOrigin) ?? [];
    group.push(call);
    routes.set(call.destinationOrigin, group);
  }
  const uncertain = calls.filter(
    (e) =>
      !e.evidence ||
      e.evidence.action === "unverified" ||
      e.inspectionStatus !== "inspected_metadata",
  ).length;
  return {
    site,
    fields: fields.filter((e) => e.eventType !== "script_read").length,
    reads: fields.filter((e) => e.eventType === "script_read").length,
    requests: calls.length,
    matches: matches.length,
    latest: times.length ? Math.max(...times) : null,
    uncertain,
    ...counts(matches),
    routes: [...routes].sort((a, b) => b[1].length - a[1].length),
  };
}

type Summary = ReturnType<typeof summarizeSite>;
function description(r: Summary) {
  if (r.matches)
    return r.matches === 1
      ? t("1 request matched what you typed before we saw a form submit.")
      : String(r.matches) +
          t(" requests matched what you typed before we saw a form submit.");
  if (r.requests)
    return t("We found no matching requests before a form submit.");
  if (r.reads)
    return t("Script reads were reported. We saw no request attempts.");
  return r.fields
    ? t("We saw form activity but no request attempts.")
    : t("No activity saved for this website.");
}
const labels = {
  observed: "Seen only",
    allowed: "Reported allowed",
  cancelled: "Reported stopped",
  unverified: "Unverified",
};
function outcomesText({ outcomes }: ReturnType<typeof counts>) {
  return (Object.keys(labels) as (keyof typeof labels)[])
    .filter((k) => outcomes[k])
    .map((k) => t(labels[k]) + " (" + String(outcomes[k]) + ")")
    .join(" / ");
}

export function SiteReport({
  history,
  site,
  sites,
  choose,
  activity,
}: {
  history: PersistedMonitoringState;
  site: string;
  sites: string[];
  choose: (s: string) => void;
  activity: () => void;
}) {
  const hours = history.retentionMs / 3600000;
  const scope = (
    <p>
      {t("Saved activity from the last")}{" "}
      {hours === 168
        ? t("7 days")
        : String(hours) + (hours === 1 ? t(" hour") : t(" hours"))}{" "}
      {t("across tabs. Older or cleared records are missing.")}
    </p>
  );
  if (!site)
    return (
      <div className="paper report">
        <h2>{t("Choose a website")}</h2>
        {scope}
        {!sites.length && (
          <p className="mt-5">
            {t(
              "No websites yet. Open the extension on a site and turn on monitoring.",
            )}
          </p>
        )}
        {sites
          .map((s) => summarizeSite(history, s))
          .sort((a, b) => (b.latest ?? 0) - (a.latest ?? 0))
          .map((r) => (
            <button
              key={r.site}
              className="report-row w-full text-left"
              onClick={() => {
                choose(r.site);
              }}
            >
              <Icon name="globe" />
              <span className="flex-1">
                <strong>{r.site}</strong>
                <span className="block caption">{description(r)}</span>
              </span>
              <span className="report-link">{t("View report")}</span>
              <Icon name="arrow" />
            </button>
          ))}
      </div>
    );
  const r = summarizeSite(history, site);
  const calls = history.networkEvents.filter(e => e.pageOrigin === site);
  const now = Date.now();
  const comparison = compareRequests(calls, now - history.retentionMs, now);
  return (
    <div className="report grid gap-5">
      <section className="paper">
        <div className="eyebrow">
          <Icon name="shield" />
          {t("Website reviewed")}
        </div>
        <h2 className="mt-2">{site}</h2>
        <div className="my-2 text-lg font-semibold">{description(r)}</div>
        {scope}
        {r.latest !== null && (
          <p>
            {t("Last activity ·")} {new Date(r.latest).toLocaleString(locale())}
          </p>
        )}
        <div className="report-stats">
          {[
            [r.fields, t("Form actions")],
            [r.requests, t("Request attempts")],
            [r.matches, t("Before-submit matches")],
            [
              r.routes
                .filter(([to]) => to && to !== site)
                .reduce((sum, [, list]) => sum + list.length, 0),
              t("Matches to other addresses"),
            ],
          ].map(([n, title]) => (
            <div key={title}>
              <strong>{n}</strong>
              {title}
            </div>
          ))}
        </div>
      </section>
      <div className="read-guide">
        <Icon name="search" />
        <div>
          <b>
            {t("Reported script reads ·")} {r.reads}
          </b>
          <p>
            {t(
              "We count the first supported read after each qualifying edit. Some reads may be missed. Reading a field alone does not show that data was sent.",
            )}
          </p>
        </div>
      </div>
      {comparison && <div className="paper"><ComparisonPanel data={comparison} matchedRoutesOnly /></div>}
      <div className="paper">
        <TrackerSummary calls={calls} />
      </div>
      <RiskOverview calls={calls} />
      <div className="report-columns">
        <section className="paper">
          <h2>{t("Where did the site try to send it?")}</h2>
          <p>
            {t(
              "Only requests with a match are shown here. We cannot tell if the data arrived.",
            )}
          </p>
          {!r.matches && (
            <p className="my-5">{t("No matching destinations to show.")}</p>
          )}
          {r.routes.map(([to, calls]) => {
            const group = counts(calls);
            return (
              <div className="report-row" key={to ?? "unknown"}>
                <Icon name="send" />
                <div className="flex-1">
                  <div className="caption">
                    {!to
                      ? t("Address unknown")
                      : to === site
                        ? t("Same address")
                        : t("Different address")}
                  </div>
                  {to && <strong>{to}</strong>}
                  <TrackerLabel origin={to} />
                  <div className="my-2 flex flex-wrap gap-2">
                    {[...group.categories].map(([name, n]) => (
                      <span className="report-chip" key={name}>
                        {name} &middot; {n}
                      </span>
                    ))}
                  </div>
                  <p>{outcomesText(group)}</p>
                </div>
              </div>
            );
          })}
          {r.routes.some(([to]) => to && to !== site) && (
            <p>
              {t("A different address may still belong to the same company.")}
            </p>
          )}
        </section>
        <aside className="grid gap-5 content-start">
          <section className="paper">
            <h2>{t("What matched?")}</h2>
            {[...r.categories].map(([name, n]) => (
              <div key={name} className="report-row justify-between">
                {name}
                <strong>{n}</strong>
              </div>
            ))}
            {!r.matches ? (
              <p>{t("No matches in saved activity.")}</p>
            ) : (
              <>
                <p>{outcomesText(r)}</p>
                <p className="mt-2">
                  {t(
                    "Seen only means we watched the attempt. A reported stop applies only to that call.",
                  )}
                </p>
              </>
            )}
          </section>
          <section className="paper">
            <h2>{t("What could we miss?")}</h2>
            {r.uncertain > 0 && (
              <div className="mt-2 font-semibold">
                {t("Requests we could not fully check ·")} {r.uncertain}{" "}
                {language() === "en" ? "of" : "/"} {r.requests}
              </div>
            )}
            <p className="mt-2">
              {t(
                "A form action alone does not mean data was sent. The extension can miss requests and page reports can be wrong.",
              )}
            </p>
            {(history.droppedEventCount > 0 ||
              history.droppedNetworkEventCount > 0) && (
              <p>{t("Some records were dropped across all sites.")}</p>
            )}
          </section>
        </aside>
      </div>
      <div className="tools print:hidden">
        <button className="primary" onClick={activity}>
          {t("View activity")} <Icon name="arrow" />
        </button>
        <button
          className="website"
          onClick={() => {
            choose("");
          }}
        >
          {t("Back to websites")}
        </button>
      </div>
    </div>
  );
}
