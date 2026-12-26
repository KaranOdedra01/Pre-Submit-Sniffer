import type { FieldEvent, NetworkEvent } from "./shared/types";

function emptyCounts() {
  return { attempts: 0, matches: 0, stops: 0, reads: 0 };
}
export type Metric = keyof ReturnType<typeof emptyCounts>;
function rank(counts: Map<string, number>) {
  return [...counts]
    .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
    .slice(0, 5);
}
export function summarizeWeek(
  fields: readonly FieldEvent[],
  calls: readonly NetworkEvent[],
  now: number,
  retentionMs: number,
) {
  const today = new Date(now);
  const days = Array.from({ length: 7 }, (_, i) => ({
    start: new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate() - 6 + i,
    ).getTime(),
    saved: false,
    counts: emptyCounts(),
  }));
  const totals = emptyCounts();
  const destinations = new Map<string, number>();
  const sources = new Map<string, number>();
  let unknown = 0;
  for (const e of [...fields, ...calls]) {
    if (e.timestamp > now || e.timestamp < now - retentionMs) continue;
    const day = days.find(
      (d, i) =>
        e.timestamp >= d.start &&
        e.timestamp < (days[i + 1]?.start ?? Infinity),
    );
    if (!day) continue;
    day.saved = true;
    function add(metric: Metric) {
      totals[metric]++;
      if (day) day.counts[metric]++;
    }
    if ("eventType" in e) {
      if (e.eventType === "script_read") add("reads");
      continue;
    }
    add("attempts");
    if (e.destinationOrigin)
      destinations.set(
        e.destinationOrigin,
        (destinations.get(e.destinationOrigin) ?? 0) + 1,
      );
    else unknown++;
    if (e.evidence?.timing === "before" && e.evidence.category !== "none") {
      add("matches");
      sources.set(e.pageOrigin, (sources.get(e.pageOrigin) ?? 0) + 1);
      if (e.evidence.action === "cancelled") add("stops");
    }
  }
  return {
    days,
    totals,
    destinations: rank(destinations),
    sources: rank(sources),
    unknown,
  };
}
