import { TrackerLabel } from "./tracker";
import { t, locale } from "./i18n";
import { useState } from "react";
import type { FieldEvent, NetworkEvent } from "./shared/types";
import { summarizeWeek, type Metric } from "./week";

const labels: Record<Metric, string> = {
  attempts: "Request attempts",
  matches: "Before-submit matches",
  stops: "Reported stops",
  reads: "Script reads",
};
const date = (time: number) =>
  new Date(time).toLocaleDateString(locale() ?? "en-US", {
    month: "short",
    day: "numeric",
  });
function Ranking({
  title,
  rows,
  empty,
  destinations = false,
}: {
  title: string;
  rows: [string, number][];
  empty: string;
  destinations?: boolean;
}) {
  return (
    <div>
      <h3 className="font-bold">{title}</h3>
      {!rows.length && <p>{empty}</p>}
      {rows.map(([address, count]) => (
        <div key={address} className="week-rank">
          <span>
            {address}
            {destinations && <TrackerLabel origin={address} />}
          </span>
          <b>{count}</b>
        </div>
      ))}
    </div>
  );
}

export function Weekly({
  calls,
  fields,
  retentionMs,
  enableWeek,
  failed,
}: {
  calls: NetworkEvent[];
  fields: FieldEvent[];
  retentionMs: number;
  enableWeek: () => void;
  failed: boolean;
}) {
  const [metric, setMetric] = useState<Metric>("matches");
  const { days, totals, sources, destinations, unknown } = summarizeWeek(
    fields,
    calls,
    Date.now(),
    retentionMs,
  );
  const peak = Math.max(1, ...days.map((d) => d.counts[metric]));
  const hours = retentionMs / 3600000;
  const count = days.filter((d) => d.saved).length;
  return (
    <section className="paper weekly" aria-label={t("Weekly privacy summary")}>
      <p>{t("History ends at browser restart or extension reload, even if you choose a longer limit.")}</p>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2>{t("Weekly privacy summary")}</h2>
        <b>
          {days
            .filter((_, i) => i === 0 || i === 6)
            .map((d) => date(d.start))
            .join(" - ")}
        </b>
      </div>
      <p>
        {count === 1
          ? t("1 of 7 days has saved activity.")
          : count
            ? String(count) + t(" of 7 days have saved activity.")
            : t("No saved activity for these days.")}{" "}
        {t(
          "Today is still in progress. Cleared or expired records and storage limits can leave gaps.",
        )}
      </p>
      {hours < 168 ? (
        <div className="week-option">
          <p>
            {t("History lasts")} {hours} {hours === 1 ? t("hour") : t("hours")}
            {t(
              ". You can keep activity from all monitored sites on this device for up to 7 days. This cannot restore old records.",
            )}
          </p>
          <button className="primary" onClick={enableWeek}>
            {t("Keep 7 days")}
          </button>
        </div>
      ) : (
        <p className="mt-2">
          {t("History is set to 7 days. You can change it under Your history.")}
        </p>
      )}
      {failed && <p role="alert">{t("Could not save the change.")}</p>}
      <div className="week-metrics" role="group" aria-label={t("Chart totals")}>
        {(Object.keys(labels) as Metric[]).map((key) => (
          <button
            key={key}
            aria-pressed={metric === key}
            onClick={() => {
              setMetric(key);
            }}
          >
            <strong>{totals[key]}</strong>
            {t(labels[key])}
          </button>
        ))}
      </div>
      <h3 className="font-bold">
        {t(labels[metric])} {t("by day")}
      </h3>
      <div className="week-days">
        {days.map((day, i) => (
          <div key={day.start} className="week-day">
            <span>{i === 6 ? t("Today") : date(day.start)}</span>
            <div className="week-track">
              <div
                style={{
                  width: String((100 * day.counts[metric]) / peak) + "%",
                }}
              />
            </div>
            <b>{day.saved ? day.counts[metric] : t("No records")}</b>
          </div>
        ))}
      </div>
      <div className="week-ranks">
        <Ranking
          title={t("Top websites by matches")}
          rows={sources}
          empty={t("No saved matches.")}
        />
        <Ranking
          title={t("Top destinations by attempts")}
          destinations
          rows={destinations}
          empty={t("No known destinations.")}
        />
      </div>
      {unknown > 0 && (
        <p>
          {t("Attempts with an unknown destination ·")} {unknown}
        </p>
      )}
      <p className="mt-4">
        {t(
          "A script read alone does not mean data was sent. Attempts include reported stops. We cannot confirm delivery.",
        )}
      </p>
    </section>
  );
}
