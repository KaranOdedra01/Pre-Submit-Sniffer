import { TrackerLabel } from "./tracker";
import { t, locale } from "./i18n";
import { RiskIndicator } from "./risk";
import { useState } from "react";
import { Icon } from "./activity";
import { category, hasMatch, outcome } from "./history";
import type { NetworkEvent } from "./shared/types";

function matches(e: NetworkEvent) {
  return hasMatch(e) && e.evidence?.timing === "before";
}
function groupRoutes(calls: readonly NetworkEvent[]) {
  const sites = new Map<string, Map<string | null, NetworkEvent[]>>();
  for (const call of calls) {
    const destinations =
      sites.get(call.pageOrigin) ?? new Map<string | null, NetworkEvent[]>();
    const group = destinations.get(call.destinationOrigin) ?? [];
    group.push(call);
    destinations.set(call.destinationOrigin, group);
    sites.set(call.pageOrigin, destinations);
  }
  return sites;
}
function totals(labels: string[]) {
  const counts = new Map<string, number>();
  for (const name of labels) counts.set(name, (counts.get(name) ?? 0) + 1);
  return [...counts];
}
function attempts(n: number) {
  return String(n) + (n === 1 ? t(" attempt") : t(" attempts"));
}
function Destination({
  from,
  to,
  calls,
}: {
  from: string;
  to: string | null;
  calls: NetworkEvent[];
}) {
  const categories = totals(calls.filter(matches).map(category));
  const outcomes = totals(calls.map(outcome));
  return (
    <li>
      <details>
        <summary>
          <div className="flex items-center justify-between gap-2">
            <span className="caption">
              {!to
                ? t("Unknown destination")
                : from === to
                  ? t("Same address")
                  : t("Different address")}
            </span>
            <span className="flow-count">
              {attempts(calls.length)} <Icon name="down" size={16} />
            </span>
          </div>
          {to && <strong>{to}</strong>}
          <TrackerLabel origin={to} explain />
          <div className="flex flex-wrap gap-2 mt-2">
            {categories.map(([label, n]) => (
              <span className="report-chip" key={label}>
                {label} &middot; {n}
              </span>
            ))}
            {!categories.length && (
              <span className="caption">
                {t("No recorded before-submit match")}
              </span>
            )}
          </div>
          <p className="mt-2">
            {outcomes
              .map(([label, n]) => label + " (" + String(n) + ")")
              .join(" / ")}
          </p>
        </summary>
        <div className="flow-events">
          {[...calls]
            .sort((a, b) => b.timestamp - a.timestamp)
            .map((e, i) => (
              <div key={i}>
                <strong>
                  {matches(e)
                    ? category(e)
                    : t("No recorded before-submit match")}{" "}
                  &middot; {outcome(e)}
                </strong>
                <RiskIndicator event={e} />
                <p>
                  {new Date(e.timestamp).toLocaleString(locale())} &middot;{" "}
                  {e.requestApi} {e.method}
                </p>
              </div>
            ))}
        </div>
      </details>
    </li>
  );
}
export function FlowMap({ calls }: { calls: readonly NetworkEvent[] }) {
  const [all, setAll] = useState(false);
  const visible = all ? calls : calls.filter(matches);
  const groups = groupRoutes(visible);
  return (
    <section className="paper flow-map" aria-label={t("Data flow map")}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2>{t("Data flow map")}</h2>
        <div className="view-switch">
          {[t("Before submit matches"), t("All attempts")].map((label, i) => (
            <button
              key={label}
              aria-pressed={all === (i === 1)}
              onClick={() => {
                setAll(i === 1);
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <p className="mt-2">
        {t(
          "Arrows show where a site tried to send data. We cannot tell if it arrived. Open a destination to see each attempt.",
        )}
      </p>
      {!visible.length ? (
        <p className="mt-5 font-semibold">
          {calls.length
            ? t(
                "No saved matches before submit. Choose All attempts to see other requests.",
              )
            : t("No saved request attempts for this selection.")}
        </p>
      ) : (
        <>
          <div className="flow-board" key={String(all)}>
            {[...groups].map(([from, destinations]) => (
              <div className="flow-tree" key={from}>
                <div className="flow-start">
                  <div className="flex items-center gap-2">
                    <Icon name="window" />
                    {t("Source website")}
                  </div>
                  <strong>{from}</strong>
                  <div>
                    {attempts(
                      [...destinations.values()].reduce(
                        (n, list) => n + list.length,
                        0,
                      ),
                    )}
                  </div>
                </div>
                <ul>
                  {[...destinations]
                    .sort((a, b) => b[1].length - a[1].length)
                    .map(([to, list]) => (
                      <Destination
                        key={to ?? "unknown"}
                        from={from}
                        to={to}
                        calls={list}
                      />
                    ))}
                </ul>
              </div>
            ))}
          </div>
          <p>
            {t(
              "Different addresses can belong to the same company. Page reports can be incomplete or wrong.",
            )}
          </p>
        </>
      )}
    </section>
  );
}
