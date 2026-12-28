import {
  isNormalizedNetworkDestinationOrigin,
  isNormalizedPageOrigin,
} from "../security/redaction.js";
import type {
  FieldControlKind,
  FieldInteractionType,
  FieldLimitationCode,
  FieldSensitivityHint,
  MonitoringStatus,
  NetworkApiType,
  NetworkCoverageFlag,
  NetworkHttpMethod,
  NetworkInspectionStatus,
  NetworkPayloadType,
  SiteAccessMode,
  SupportedFieldType,
} from "./types.js";

export const SAFE_EVENT_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

export const CONTROL_KINDS: ReadonlySet<string> = new Set<FieldControlKind>([
  "input",
  "textarea",
  "select",
  "contenteditable",
  "form",
]);

export const INTERACTION_TYPES: ReadonlySet<string> =
  new Set<FieldInteractionType>([
    "script_read",
    "focus",
    "input",
    "change",
    "blur",
    "submit",
  ]);

export const SENSITIVITY_HINTS: ReadonlySet<string> =
  new Set<FieldSensitivityHint>([
    "password",
    "email",
    "tel",
    "card_like",
    "text_or_other",
    "unknown",
  ]);

export const SUPPORTED_FIELD_TYPES: ReadonlySet<string> =
  new Set<SupportedFieldType>([
    "text",
    "password",
    "email",
    "tel",
    "number",
    "search",
    "url",
    "date",
    "datetime-local",
    "month",
    "week",
    "time",
    "checkbox",
    "radio",
    "file",
    "hidden",
    "textarea",
    "select-one",
    "select-multiple",
    "contenteditable",
    "form",
    "other",
  ]);

export const LIMITATION_CODES: ReadonlySet<string> =
  new Set<FieldLimitationCode>([
    "closed_shadow_dom_unobserved",
    "missing_frame_id",
    "event_queue_overflow",
  ]);

export const SITE_ACCESS_MODES: ReadonlySet<string> = new Set<SiteAccessMode>([
  "none",
  "active_tab_temporary",
  "persistent_origin",
]);

export const MONITORING_STATUSES: ReadonlySet<string> =
  new Set<MonitoringStatus>(["active", "paused", "unavailable"]);

export const NETWORK_API_TYPES: ReadonlySet<string> = new Set<NetworkApiType>([
  "fetch",
  "xhr",
  "sendBeacon",
  "websocket",
]);

export const NETWORK_HTTP_METHODS: ReadonlySet<string> =
  new Set<NetworkHttpMethod>([
    "GET",
    "POST",
    "PUT",
    "PATCH",
    "DELETE",
    "HEAD",
    "OPTIONS",
    "SEND",
    "OTHER",
  ]);

export const NETWORK_PAYLOAD_TYPES: ReadonlySet<string> =
  new Set<NetworkPayloadType>([
    "none",
    "text",
    "json_like",
    "url_search_params",
    "form_data",
    "array_buffer",
    "blob",
    "readable_stream",
    "unsupported",
  ]);

export const NETWORK_INSPECTION_STATUSES: ReadonlySet<string> =
  new Set<NetworkInspectionStatus>([
    "inspected_metadata",
    "uninspected_stream",
    "uninspected_binary",
    "uninspected_locked",
    "uninspected_opaque",
    "uninspected_error",
  ]);

export const NETWORK_COVERAGE_FLAGS: ReadonlySet<string> =
  new Set<NetworkCoverageFlag>([
    "late_injection",
    "wrapper_tampered",
    "early_buffer_overflow",
    "bridge_handshake_timeout",
    "destination_unverified",
    "missing_frame_id",
  ]);

const utf8Encoder = new TextEncoder();

export function getUtf8ByteLength(value: string): number {
  // Serialized event metadata is usually ASCII. Avoid a byte array per event.
  return /^[\p{ASCII}]*$/u.test(value) ? value.length : utf8Encoder.encode(value).byteLength;
}

export function getSerializedUtf8Bytes(value: unknown): number {
  const serialized: string | undefined = JSON.stringify(value);
  return typeof serialized === "string" ? getUtf8ByteLength(serialized) : 0;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function hasOnlyAllowedKeys(
  record: Record<string, unknown>,
  allowedKeys: ReadonlySet<string>,
): boolean {
  return Object.keys(record).every((key) => allowedKeys.has(key));
}

export function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
}

export function isOriginArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.every(
      (item) => typeof item === "string" && isNormalizedPageOrigin(item),
    )
  );
}

export function isNonNegativeFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

export function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1;
}

export function isLimitationsArray(
  value: unknown,
): value is readonly FieldLimitationCode[] {
  if (!Array.isArray(value) || value.length > LIMITATION_CODES.size) {
    return false;
  }

  const seen = new Set<string>();
  for (const item of value) {
    if (
      typeof item !== "string" ||
      !LIMITATION_CODES.has(item) ||
      seen.has(item)
    ) {
      return false;
    }
    seen.add(item);
  }
  return true;
}

export function isNetworkCoverageFlagsArray(
  value: unknown,
): value is readonly NetworkCoverageFlag[] {
  if (!Array.isArray(value) || value.length > NETWORK_COVERAGE_FLAGS.size) {
    return false;
  }

  const seen = new Set<string>();
  for (const item of value) {
    if (
      typeof item !== "string" ||
      !NETWORK_COVERAGE_FLAGS.has(item) ||
      seen.has(item)
    ) {
      return false;
    }
    seen.add(item);
  }
  return true;
}

export function isValidBodyByteLength(value: unknown): value is number | null {
  if (value === null) {
    return true;
  }
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= Number.MAX_SAFE_INTEGER
  );
}

export function isValidDestinationOrigin(
  value: unknown,
): value is string | null {
  if (value === null) {
    return true;
  }
  return isNormalizedNetworkDestinationOrigin(value);
}

export function isSafeEventId(value: unknown): value is string {
  return typeof value === "string" && SAFE_EVENT_ID_PATTERN.test(value);
}

export function isFieldControlKind(value: unknown): value is FieldControlKind {
  return typeof value === "string" && CONTROL_KINDS.has(value);
}

export function validRead(value: Record<string, unknown>): boolean {
  return (
    value["eventType"] !== "script_read" ||
    (value["controlKind"] === "input" &&
      value["fieldType"] !== "password" &&
      ["email", "tel", "card_like"].some(
        (hint) => hint === value["sensitivityHint"],
      ))
  );
}

export function isFieldInteractionType(
  value: unknown,
): value is FieldInteractionType {
  return typeof value === "string" && INTERACTION_TYPES.has(value);
}

export function isFieldSensitivityHint(
  value: unknown,
): value is FieldSensitivityHint {
  return typeof value === "string" && SENSITIVITY_HINTS.has(value);
}

export function isSupportedFieldType(
  value: unknown,
): value is SupportedFieldType {
  return typeof value === "string" && SUPPORTED_FIELD_TYPES.has(value);
}
