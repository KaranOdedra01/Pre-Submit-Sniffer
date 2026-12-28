import type { ContentNetworkAttempt } from "./types";

export const modes = ["monitor", "warn", "strict"] as const;
export type Mode = (typeof modes)[number];
export function isMode(value: unknown): value is Mode {
  return modes.some((m) => m === value);
}
export function policyKey(origin: string) {
  return "protection:" + origin;
}

export function rulePrefix(origin: string) {
  return "fetch-rule:" + origin + "/";
}
export function ruleKey(origin: string, destination: string) {
  return rulePrefix(origin) + destination;
}
export type Rule = "allow" | "cancel";
export function isRule(v: unknown): v is Rule {
  return v === "allow" || v === "cancel";
}

// A consistency check, never proof of an actual choice or cancellation.
export function plausibleReport(a: ContentNetworkAttempt, mode: Mode, rule?: Rule) {
  const evidence = a.evidence;
  if (!evidence || a.eventId !== "page_attempt") return false;
  if (a.requestApi === "websocket" ? a.method !== "SEND" : a.method === "SEND")
    return false;
  if (a.requestApi === "sendBeacon" && a.method !== "POST") return false;
  if (evidence.category !== "none" &&
      (!["none", "text", "json_like", "url_search_params", "form_data"].includes(a.payloadType) ||
       a.inspectionStatus !== "inspected_metadata"))
    return false;
  if (a.coverageFlags?.some((flag) => flag === "wrapper_tampered" || flag === "destination_unverified"))
    return evidence.action === "unverified";
  if (evidence.action === "unverified") return true;
  const requiresDecision = mode !== "monitor" && evidence.category !== "none" &&
    a.requestApi !== "websocket" && ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"].includes(a.method);
  if (evidence.action === "observed") return !requiresDecision;
  if (!requiresDecision) return false;
  if (rule) return evidence.action === (rule === "allow" ? "allowed" : "cancelled");
  return mode === "warn" || evidence.action === "cancelled";
}
