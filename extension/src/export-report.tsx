import { ComparisonPanel } from "./comparison-panel";
import { useState } from "react";
import { t, locale } from "./i18n";
import { localDate, summarizeReport, type ReportEvent } from "./export-data";

export function ExportReport({
  events,
  site,
  filter,
  refinements = [],
  destination,
  retentionMs,
  close,
}: {
  events: readonly ReportEvent[];
  site: string;
  filter: string;
  refinements?: readonly string[];
  destination: string;
  retentionMs: number;
  close: () => void;
}) {
  const now = Date.now();
  const min = localDate(now - retentionMs),
    max = localDate(now);
  const [range, setRange] = useState({
    from: min,
    to: max,
    prevMin: min,
    prevMax: max,
  });
  let { from, to } = range;
  if (range.prevMin !== min || range.prevMax !== max) {
    from =
      range.from === range.prevMin
        ? min
        : range.from < min
          ? min
          : range.from > max
            ? max
            : range.from;
    to =
      range.to === range.prevMax
        ? max
        : range.to > max
          ? max
          : range.to < min
            ? min
            : range.to;
    if (from > to) from = to;
    setRange({ from, to, prevMin: min, prevMax: max });
  }
  const setFrom = (next: string) => {
    setRange((prev) => ({ ...prev, from: next }));
  };
  const setTo = (next: string) => {
    setRange((prev) => ({ ...prev, to: next }));
  };
  const [details, setDetails] = useState(false);
  const [reduced, setReduced] = useState(false);
  const valid = from && to && from <= to && to <= max && from >= min;
  const { events: rows, ...summary } = summarizeReport(
    events,
    from,
    to,
    now,
    retentionMs,
  );
  const { daily, totals, trackers, destinations } = summary;
  const peak = Math.max(1, ...daily.map((d) => d.attempts));
  const ready = valid && totals.records > 0;
  function download() {
    const activeFilter = [filter, ...refinements].join(" · ");
    const data = reduced ? {
      source: summary.source,
      range: { from, to },
      filter: activeFilter,
      siteFiltered: Boolean(site),
      destinationFiltered: Boolean(destination),
      totals,
      daily,
    } : {
      ...summary,
      scope: {
        website: site || null,
        filter: activeFilter,
        destination: destination || null,
      },
      events: details ? rows : undefined,
    };
    const link = document.createElement("a");
    link.href = URL.createObjectURL(
      new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
    );
    link.download = "privacy-" + from + "_" + to + ".json";
    link.click();
    setTimeout(() => {
      URL.revokeObjectURL(link.href);
    }, 1000);
  }
  return (
    <main className="export-page">
      <section className="paper export-controls">
        <div>
          <h1>{t("Save report")}</h1>
          <button onClick={close}>{t("Close")}</button>
        </div>
        <div>
          <label>
            {t("From date")}{" "}
            <input
              type="date"
              min={min}
              max={max}
              value={from}
              onChange={(e) => {
                setFrom(e.target.value);
              }}
            />
          </label>
          <label>
            {t("To date")}{" "}
            <input
              type="date"
              min={min}
              max={max}
              value={to}
              onChange={(e) => {
                setTo(e.target.value);
              }}
            />
          </label>
          <button
            onClick={() => {
              setFrom(max);
              setTo(max);
            }}
          >
            {t("Today")}
          </button>
          <button
            onClick={() => {
              setFrom(min);
              setTo(max);
            }}
          >
            {t("All saved days")}
          </button>
        </div>
        <div>
          <label>
            <input type="checkbox" checked={reduced}
              onChange={(e) => { setReduced(e.target.checked); }} />{" "}
            {t("Daily totals only. Hide addresses, times and individual events.")}
          </label>
          <label>
            <input
              type="checkbox"
              disabled={reduced}
              checked={!reduced && details}
              onChange={(e) => {
                setDetails(e.target.checked);
              }}
            />{" "}
            {t("Include individual events in JSON")}
          </label>
          <button disabled={!ready} onClick={download}>
            {t("Download JSON")}
          </button>
          <button
            disabled={!ready}
            className="primary"
            onClick={() => {
              window.print();
            }}
          >
            {t("Print / Save PDF")}
          </button>
        </div>
        <p>
          {t(
            "Check the addresses and dates before sharing. Files stay on your device after you clear history.",
          )}
        </p>
        {!ready && (
          <strong role="alert">
            {valid
              ? t("No records")
              : t("Choose a valid date range within saved history.")}
          </strong>
        )}
      </section>
      {ready && (
        <article className="paper export-preview">
          <header>
            <strong>Pre-Submit Sniffer</strong>
            {!reduced && <span>
              {new Date(now).toLocaleString(locale())} ·{" "}
              {summary.range.timeZone}
            </span>}
          </header>
          <h2>{t("Privacy report")}</h2>
          <p>
            <b>{reduced ? t("Daily totals only") : site || t("All websites")}</b> · {[filter, ...refinements].map(t).join(" · ")}{" "}
            {!reduced && destination && " → " + destination}
          </p>
          <p>
            {from} — {to} · {t("Saved records only")}
          </p>
          <div className="export-totals">
            {(
              [
                [t("Request attempts"), totals.attempts],
                [t("Before-submit matches"), totals.matches],
                [t("Reported stops"), totals.reportedStops],
                [t("Script reads"), totals.reads],
                [t("Form actions"), totals.formActions],
              ] as const
            ).map(([label, n]) => (
              <div key={label}>
                <strong>{n}</strong>
                {label}
              </div>
            ))}
          </div>
          <p>
            {t(
              "A script read alone does not mean data was sent. Attempts include reported stops. We cannot confirm delivery.",
            )}
          </p>
          <h3>{t("Days with saved activity")}</h3>
          <div className="export-legend">
            {t("Request attempts")} <b> / {t("Before-submit matches")}</b>
          </div>
          {daily.map((d) => (
            <div className="export-bar" key={d.date}>
              <span>{d.date}</span>
              <div>
                <i style={{ width: String((100 * d.attempts) / peak) + "%" }} />
                <i style={{ width: String((100 * d.matches) / peak) + "%" }} />
              </div>
              <span>
                {d.attempts} / <b>{d.matches}</b>
              </span>
            </div>
          ))}
          {!reduced && <>
          <ComparisonPanel data={summary.comparison} />
          <h3>{t("Known tracker addresses")}</h3>
          <p>
            {t(
              "These names come from a local list. A listed address does not prove tracking or delivery.",
            )}
          </p>
          {trackers.length === 0 && (
            <p>
              {t(
                "No saved destination matched our list. Some trackers may be missing.",
              )}
            </p>
          )}
          {[
            {
              label: t("Known trackers"),
              items: trackers.map((x) => ({
                ...x,
                label: x.name + " · " + t(x.category),
              })),
            },
            {
              label: t("Request destinations"),
              items: destinations.map((x) => ({
                ...x,
                label: x.origin ?? t("Unknown destination"),
              })),
            },
          ].map(
            ({ label, items }) =>
              items.length > 0 && (
                <table key={label}>
                  <thead>
                    <tr>
                      <th>{label}</th>
                      <th>{t("Request attempts")}</th>
                      <th>{t("Before-submit matches")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((x) => (
                      <tr key={x.label}>
                        <td>{x.label}</td>
                        <td>{x.attempts}</td>
                        <td>{x.matches}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ),
          )}
          </>}
        </article>
      )}
    </main>
  );
}
