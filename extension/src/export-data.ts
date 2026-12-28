import { compareRequests } from "./request-comparison";
import { identifyTracker, type purposes } from "./shared/trackers";
import { hasMatch } from "./history";
import type { FieldEvent, NetworkEvent } from "./shared/types";

export type ReportEvent = FieldEvent | NetworkEvent;
export function localDate(ms: number) {
  const d = new Date(ms);
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
}

export function summarizeReport(
  events: readonly ReportEvent[],
  from: string,
  to: string,
  now: number,
  retentionMs: number,
) {
  const selected = events.filter((e) => {
    const day = localDate(e.timestamp);
    return (
      e.timestamp >= now - retentionMs &&
      e.timestamp <= now &&
      day >= from &&
      day <= to
    );
  });
  const calls = selected.filter((e): e is NetworkEvent => "requestApi" in e);
  const reads = selected.filter(
    (e) => "eventType" in e && e.eventType === "script_read",
  ).length;
  const destinations = new Map<
    string | null,
    { attempts: number; matches: number }
  >();
  const daily = new Map<
    string,
    { attempts: number; matches: number; records: number }
  >();
  for (const e of selected) {
    const date = localDate(e.timestamp);
    const day = daily.get(date) ?? { attempts: 0, matches: 0, records: 0 };
    day.records++;
    daily.set(date, day);
    if (!("requestApi" in e)) continue;
    const target = destinations.get(e.destinationOrigin) ?? {
      attempts: 0,
      matches: 0,
    };
    target.attempts++;
    day.attempts++;
    if (hasMatch(e)) {
      target.matches++;
      day.matches++;
    }
    destinations.set(e.destinationOrigin, target);
  }
  const start = new Date(from + "T00:00:00").getTime();
  const end = new Date(to + "T23:59:59.999").getTime();
  return {
    comparison: compareRequests(calls, Math.max(start, now - retentionMs), Math.min(end, now)),
    source:
      "Untrusted page reports and field metadata. Delivery unverified. Listed addresses alone do not prove tracking. Only retained records are included.",
    generatedAt: new Date(now).toISOString(),
    range: {
      from,
      to,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      retentionMs,
    },
    totals: {
      records: selected.length,
      attempts: calls.length,
      matches: calls.filter(hasMatch).length,
      reportedStops: calls.filter((e) => e.evidence?.action === "cancelled")
        .length,
      reads,
      formActions: selected.length - calls.length - reads,
    },
    daily: [...daily]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, row]) => ({ date, ...row })),
    trackers: trackerCounts(calls),
    destinations: [...destinations]
      .map(([origin, row]) => ({ origin, ...row }))
      .sort((a, b) => b.attempts - a.attempts),
    events: selected.map((e) => {
      const { pageOrigin, timestamp } = e;
      if ("requestApi" in e) {
        const {
          destinationOrigin,
          requestApi,
          method,
          payloadType,
          inspectionStatus,
          evidence,
        } = e;
        return {
          pageOrigin,
          timestamp,
          destinationOrigin,
          requestApi,
          method,
          payloadType,
          inspectionStatus,
          ...(e.browserObservation ? { browserObservation: e.browserObservation } : {}),
          evidence: evidence && {
            category: evidence.category,
            ...(evidence.categories ? { categories: evidence.categories } : {}),
            ...(evidence.sources ? { sources: evidence.sources } : {}),
            timing: evidence.timing,
            action: evidence.action,
          },
        };
      }
      return {
        pageOrigin,
        timestamp,
        eventType: e.eventType,
        sensitivityHint: e.sensitivityHint,
      };
    }),
  };
}

export function trackerCounts(calls: readonly NetworkEvent[]) {
  const providers = new Map<
    string,
    { attempts: number; matches: number; category: keyof typeof purposes }
  >();
  for (const call of calls) {
    const entry = identifyTracker(call.destinationOrigin);
    if (!entry) continue;
    const stats = providers.get(entry.name) ?? {
      attempts: 0,
      matches: 0,
      category: entry.category,
    };
    stats.attempts++;
    if (hasMatch(call)) stats.matches++;
    providers.set(entry.name, stats);
  }
  return [...providers]
    .sort((a, b) => b[1].attempts - a[1].attempts)
    .map(([name, stats]) => ({ name, ...stats }));
}
