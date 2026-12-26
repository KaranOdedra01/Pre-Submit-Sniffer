import type { NetworkEvent } from "./shared/types";

function counters() {
  return { attempts: 0, beforeSubmitMatches: 0, browserMetadata: 0, uninspected: 0 };
}

function periods() {
  return { earlier: counters(), later: counters() };
}

// Split by elapsed time, including local dates with a clock change.
// The midpoint belongs to the later period. Keep missing destinations distinct.
export function compareRequests(calls: readonly NetworkEvent[], start: number, end: number) {
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return;
  const midpoint = start + Math.floor((end - start) / 2);
  const totals = periods();
  const targets = new Map<string | null, ReturnType<typeof periods>>();
  for (const call of calls) {
    if (call.timestamp < start || call.timestamp > end) continue;
    const period = call.timestamp < midpoint ? "earlier" : "later";
    const target = targets.get(call.destinationOrigin) ?? periods();
    targets.set(call.destinationOrigin, target);
    for (const row of [totals[period], target[period]]) {
      row.attempts++;
      if (call.evidence?.timing === "before" && call.evidence.category !== "none")
        row.beforeSubmitMatches++;
      if (call.browserObservation === "onBeforeRequest") row.browserMetadata++;
      if (call.inspectionStatus !== "inspected_metadata") row.uninspected++;
    }
  }
  if (!targets.size) return;
  return {
    start, midpoint, end, ...totals,
    destinations: [...targets].map(([origin, counts]) => ({ origin, ...counts }))
      .sort((a, b) => b.later.attempts + b.earlier.attempts - a.later.attempts - a.earlier.attempts ||
        (a.origin ?? "").localeCompare(b.origin ?? "")),
  };
}
