import { hasMatch } from "./history";
import { priorities, privacyRisk } from "./security/risk-engine";
import { identifyTracker } from "./shared/trackers";
import type { FieldEvent, NetworkEvent } from "./shared/types";

export const outcomes = {
  observed: "Attempt seen",
  allowed: "Reported allowed",
  cancelled: "Reported stopped",
  unverified: "Not verified",
} as const;

export function activityScope(fields: readonly FieldEvent[], calls: readonly NetworkEvent[],
  api: string, outcome: string, destination: string) {
  const requests = calls.filter(e =>
    (!destination || e.destinationOrigin === destination) &&
    (!api || e.requestApi === api) &&
    (!outcome || (e.evidence?.action ?? "unverified") === outcome));
  // All and the field-only buttons clear request refinements when chosen.
  return {
    All: [...fields, ...calls],
    Requests: requests,
    "Known trackers": requests.filter(e => identifyTracker(e.destinationOrigin)),
    Matches: requests.filter(hasMatch),
    "Browser metadata": requests.filter(e => e.browserObservation === "onBeforeRequest"),
    "Protection decisions": requests.filter(e =>
      e.evidence?.action === "allowed" || e.evidence?.action === "cancelled"),
    "Reported stops": requests.filter(e => e.evidence?.action === "cancelled"),
    "Script reads": fields.filter(e => e.eventType === "script_read"),
    "Form actions": fields.filter(e => e.eventType !== "script_read"),
  };
}

export function activityTimeline(groups: ReturnType<typeof activityScope>, filter: string) {
  const rows = Object.hasOwn(groups, filter)
    ? groups[filter as keyof typeof groups]
    : groups.Requests.filter(e => priorities[privacyRisk(e).level] === filter);
  return [...rows].sort((a, b) => b.timestamp - a.timestamp);
}
