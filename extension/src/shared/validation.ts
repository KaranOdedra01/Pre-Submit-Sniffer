import {
  isNormalizedPageOrigin,
  isSyntheticFieldId,
} from "../security/redaction.js";
import {
  MAX_RECORDED_LIMITATIONS,
  MONITORING_BATCH_MAX_SIZE,
  MONITORING_MAX_EVENTS,
  type ContentFieldBatchMessage,
  type ContentFieldInteraction,
  type ExtensionRuntimeRequest,
  type ExtensionRuntimeResponse,
  type ExtensionToContentMessage,
  type FieldControlKind,
  type FieldEvent,
  type FieldInteractionType,
  type FieldLimitationCode,
  type FieldSensitivityHint,
  type MonitoringRuntimeRequest,
  type MonitoringRuntimeResponse,
  type MonitoringStateSummary,
  type MonitoringStatus,
  type PersistedMonitoringState,
  type RecordedLimitationEntry,
  type SessionMonitoringState,
  type SiteAccessMode,
  type SupportedFieldType,
} from "./types.js";

const SAFE_EVENT_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

const CONTROL_KINDS: ReadonlySet<string> = new Set<FieldControlKind>([
  "input",
  "textarea",
  "select",
  "contenteditable",
  "form",
]);

const INTERACTION_TYPES: ReadonlySet<string> = new Set<FieldInteractionType>([
  "focus",
  "input",
  "change",
  "blur",
  "submit",
]);

const SENSITIVITY_HINTS: ReadonlySet<string> = new Set<FieldSensitivityHint>([
  "password",
  "email",
  "tel",
  "card_like",
  "text_or_other",
  "unknown",
]);

const SUPPORTED_FIELD_TYPES: ReadonlySet<string> = new Set<SupportedFieldType>([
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

const LIMITATION_CODES: ReadonlySet<string> = new Set<FieldLimitationCode>([
  "closed_shadow_dom_unobserved",
  "missing_frame_id",
  "event_queue_overflow",
]);

const SITE_ACCESS_MODES: ReadonlySet<string> = new Set<SiteAccessMode>([
  "none",
  "active_tab_temporary",
  "persistent_origin",
]);

const MONITORING_STATUSES: ReadonlySet<string> = new Set<MonitoringStatus>([
  "active",
  "paused",
  "unavailable",
]);

const CONTENT_INTERACTION_KEYS: ReadonlySet<string> = new Set([
  "eventId",
  "fieldId",
  "controlKind",
  "fieldType",
  "sensitivityHint",
  "eventType",
  "inShadowDom",
  "timestamp",
  "sequence",
  "limitations",
]);

const FIELD_EVENT_KEYS: ReadonlySet<string> = new Set([
  "eventId",
  "schemaVersion",
  "fieldId",
  "controlKind",
  "fieldType",
  "sensitivityHint",
  "eventType",
  "inShadowDom",
  "timestamp",
  "sequence",
  "tabId",
  "frameId",
  "pageOrigin",
  "limitations",
]);

const LEGACY_PERSISTED_STATE_KEYS: ReadonlySet<string> = new Set([
  "schemaVersion",
  "globalEnabled",
  "pausedOrigins",
  "authorizedOrigins",
  "retentionMs",
  "maxEvents",
  "events",
]);

const PERSISTED_STATE_KEYS: ReadonlySet<string> = new Set([
  "schemaVersion",
  "globalEnabled",
  "pausedOrigins",
  "authorizedOrigins",
  "retentionMs",
  "maxEvents",
  "events",
  "droppedEventCount",
  "recordedLimitations",
]);

const RECORDED_LIMITATION_ENTRY_KEYS: ReadonlySet<string> = new Set([
  "limitationId",
  "timestamp",
]);

const MONITORING_STATE_SUMMARY_KEYS: ReadonlySet<string> = new Set([
  "globalEnabled",
  "status",
  "siteAccessMode",
  "currentOrigin",
  "totalEventCount",
  "originEventCount",
  "droppedEventCount",
  "latestOriginEvent",
  "pausedOrigins",
  "authorizedOrigins",
]);

const ERROR_RESPONSE_KEYS: ReadonlySet<string> = new Set([
  "ok",
  "errorCode",
  "message",
]);

const EVENTS_RECORDED_RESPONSE_KEYS: ReadonlySet<string> = new Set([
  "ok",
  "kind",
  "recordedCount",
  "deduplicatedCount",
]);

const MONITOR_READY_RESPONSE_KEYS: ReadonlySet<string> = new Set([
  "ok",
  "kind",
]);

const MONITOR_STOPPED_RESPONSE_KEYS: ReadonlySet<string> = new Set([
  "ok",
  "kind",
]);

const LIMITATION_RECORDED_RESPONSE_KEYS: ReadonlySet<string> = new Set([
  "ok",
  "kind",
  "applied",
  "totalDroppedEventCount",
]);

const MONITORING_STATE_RESPONSE_KEYS: ReadonlySet<string> = new Set([
  "ok",
  "kind",
  "summary",
]);

const HISTORY_CLEARED_RESPONSE_KEYS: ReadonlySet<string> = new Set([
  "ok",
  "kind",
  "removedCount",
]);

const TAB_ACTIVATED_RESPONSE_KEYS: ReadonlySet<string> = new Set([
  "ok",
  "kind",
  "tabId",
  "pageOrigin",
  "siteAccessMode",
]);

const PERMISSIONS_SYNCED_RESPONSE_KEYS: ReadonlySet<string> = new Set([
  "ok",
  "kind",
  "authorizedOrigins",
]);

const LEGACY_SESSION_STATE_KEYS: ReadonlySet<string> = new Set(["activeTabs"]);

const SESSION_STATE_KEYS: ReadonlySet<string> = new Set([
  "activeTabs",
  "readyTabs",
]);

const RECORD_MONITORING_LIMITATION_KEYS: ReadonlySet<string> = new Set([
  "type",
  "limitationId",
  "limitation",
  "droppedCount",
  "timestamp",
]);

const TEMPORARY_TAB_AUTH_KEYS: ReadonlySet<string> = new Set([
  "tabId",
  "pageOrigin",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOnlyAllowedKeys(
  record: Record<string, unknown>,
  allowedKeys: ReadonlySet<string>,
): boolean {
  return Object.keys(record).every((key) => allowedKeys.has(key));
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isOriginArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.every(
      (item) => typeof item === "string" && isNormalizedPageOrigin(item),
    )
  );
}

function isNonNegativeFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1;
}

function isLimitationsArray(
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

export function isSafeEventId(value: unknown): value is string {
  return typeof value === "string" && SAFE_EVENT_ID_PATTERN.test(value);
}

export function isFieldControlKind(value: unknown): value is FieldControlKind {
  return typeof value === "string" && CONTROL_KINDS.has(value);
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

export function isExtensionRuntimeRequest(
  value: unknown,
): value is ExtensionRuntimeRequest {
  if (!isRecord(value)) {
    return false;
  }
  return value["type"] === "GET_EXTENSION_STATUS";
}

export function isExtensionRuntimeResponse(
  value: unknown,
): value is ExtensionRuntimeResponse {
  if (!isRecord(value)) {
    return false;
  }

  if (value["ok"] === true) {
    return (
      typeof value["extensionName"] === "string" &&
      typeof value["extensionVersion"] === "string" &&
      value["milestone"] === "M0" &&
      value["monitoringActive"] === false &&
      typeof value["serviceWorkerStartedAt"] === "number" &&
      Number.isFinite(value["serviceWorkerStartedAt"]) &&
      isStringArray(value["permissionsDeclared"])
    );
  }

  if (value["ok"] === false) {
    return (
      (value["errorCode"] === "INVALID_REQUEST" ||
        value["errorCode"] === "INTERNAL_ERROR") &&
      typeof value["message"] === "string"
    );
  }

  return false;
}

export function isContentFieldInteraction(
  value: unknown,
): value is ContentFieldInteraction {
  if (!isRecord(value) || !hasOnlyAllowedKeys(value, CONTENT_INTERACTION_KEYS)) {
    return false;
  }

  const limitations = value["limitations"];
  if (limitations !== undefined && !isLimitationsArray(limitations)) {
    return false;
  }

  return (
    isSafeEventId(value["eventId"]) &&
    typeof value["fieldId"] === "string" &&
    isSyntheticFieldId(value["fieldId"]) &&
    isFieldControlKind(value["controlKind"]) &&
    isSupportedFieldType(value["fieldType"]) &&
    isFieldSensitivityHint(value["sensitivityHint"]) &&
    isFieldInteractionType(value["eventType"]) &&
    typeof value["inShadowDom"] === "boolean" &&
    isNonNegativeFiniteNumber(value["timestamp"]) &&
    isPositiveInteger(value["sequence"])
  );
}

export function isContentFieldBatchMessage(
  value: unknown,
): value is ContentFieldBatchMessage {
  if (!isRecord(value)) {
    return false;
  }
  if (
    Object.keys(value).length !== 2 ||
    value["type"] !== "RECORD_FIELD_INTERACTIONS"
  ) {
    return false;
  }

  const interactions = value["interactions"];
  return (
    Array.isArray(interactions) &&
    interactions.length >= 1 &&
    interactions.length <= MONITORING_BATCH_MAX_SIZE &&
    interactions.every(isContentFieldInteraction)
  );
}

export function isFieldEvent(value: unknown): value is FieldEvent {
  if (!isRecord(value) || !hasOnlyAllowedKeys(value, FIELD_EVENT_KEYS)) {
    return false;
  }

  const limitations = value["limitations"];
  if (limitations !== undefined && !isLimitationsArray(limitations)) {
    return false;
  }

  const tabId = value["tabId"];
  const frameId = value["frameId"];

  return (
    isSafeEventId(value["eventId"]) &&
    value["schemaVersion"] === 1 &&
    typeof value["fieldId"] === "string" &&
    isSyntheticFieldId(value["fieldId"]) &&
    isFieldControlKind(value["controlKind"]) &&
    isSupportedFieldType(value["fieldType"]) &&
    isFieldSensitivityHint(value["sensitivityHint"]) &&
    isFieldInteractionType(value["eventType"]) &&
    typeof value["inShadowDom"] === "boolean" &&
    isNonNegativeFiniteNumber(value["timestamp"]) &&
    isPositiveInteger(value["sequence"]) &&
    typeof tabId === "number" &&
    Number.isInteger(tabId) &&
    tabId >= 0 &&
    typeof frameId === "number" &&
    Number.isInteger(frameId) &&
    frameId >= -1 &&
    typeof value["pageOrigin"] === "string" &&
    isNormalizedPageOrigin(value["pageOrigin"])
  );
}

export interface LegacyPersistedMonitoringState {
  readonly schemaVersion: 1;
  readonly globalEnabled: boolean;
  readonly pausedOrigins: readonly string[];
  readonly authorizedOrigins: readonly string[];
  readonly retentionMs: number;
  readonly maxEvents: number;
  readonly events: readonly FieldEvent[];
}

function isRecordedLimitationEntry(
  value: unknown,
): value is RecordedLimitationEntry {
  if (
    !isRecord(value) ||
    !hasOnlyAllowedKeys(value, RECORDED_LIMITATION_ENTRY_KEYS)
  ) {
    return false;
  }
  return (
    isSafeEventId(value["limitationId"]) &&
    isNonNegativeFiniteNumber(value["timestamp"])
  );
}

function hasValidPersistedBaseFields(
  value: Record<string, unknown>,
): boolean {
  const retentionMs = value["retentionMs"];
  const maxEvents = value["maxEvents"];
  const events = value["events"];

  return (
    value["schemaVersion"] === 1 &&
    typeof value["globalEnabled"] === "boolean" &&
    isOriginArray(value["pausedOrigins"]) &&
    isOriginArray(value["authorizedOrigins"]) &&
    typeof retentionMs === "number" &&
    Number.isFinite(retentionMs) &&
    retentionMs > 0 &&
    isPositiveInteger(maxEvents) &&
    maxEvents <= MONITORING_MAX_EVENTS &&
    Array.isArray(events) &&
    events.length <= maxEvents &&
    events.every(isFieldEvent)
  );
}

export function isLegacyPersistedMonitoringState(
  value: unknown,
): value is LegacyPersistedMonitoringState {
  return (
    isRecord(value) &&
    hasOnlyAllowedKeys(value, LEGACY_PERSISTED_STATE_KEYS) &&
    hasValidPersistedBaseFields(value)
  );
}

export function isPersistedMonitoringState(
  value: unknown,
): value is PersistedMonitoringState {
  if (!isRecord(value) || !hasOnlyAllowedKeys(value, PERSISTED_STATE_KEYS)) {
    return false;
  }

  const droppedEventCount = value["droppedEventCount"];
  const recordedLimitations = value["recordedLimitations"];

  return (
    hasValidPersistedBaseFields(value) &&
    isNonNegativeFiniteNumber(droppedEventCount) &&
    Number.isInteger(droppedEventCount) &&
    Array.isArray(recordedLimitations) &&
    recordedLimitations.length <= MAX_RECORDED_LIMITATIONS &&
    recordedLimitations.every(isRecordedLimitationEntry)
  );
}

export function isMonitoringRuntimeRequest(
  value: unknown,
): value is MonitoringRuntimeRequest {
  if (!isRecord(value)) {
    return false;
  }

  switch (value["type"]) {
    case "RECORD_FIELD_INTERACTIONS":
      return isContentFieldBatchMessage(value);
    case "FIELD_MONITOR_READY":
      return Object.keys(value).length === 1;
    case "FIELD_MONITOR_STOPPED":
      return Object.keys(value).length === 1;
    case "RECORD_MONITORING_LIMITATION":
      return (
        hasOnlyAllowedKeys(value, RECORD_MONITORING_LIMITATION_KEYS) &&
        Object.keys(value).length === RECORD_MONITORING_LIMITATION_KEYS.size &&
        isSafeEventId(value["limitationId"]) &&
        value["limitation"] === "event_queue_overflow" &&
        isPositiveInteger(value["droppedCount"]) &&
        isNonNegativeFiniteNumber(value["timestamp"])
      );
    case "GET_MONITORING_STATE": {
      const pageOrigin = value["pageOrigin"];
      if (
        pageOrigin !== undefined &&
        (typeof pageOrigin !== "string" || !isNormalizedPageOrigin(pageOrigin))
      ) {
        return false;
      }
      const tabId = value["tabId"];
      if (
        tabId !== undefined &&
        (typeof tabId !== "number" || !Number.isInteger(tabId) || tabId < 0)
      ) {
        return false;
      }
      return hasOnlyAllowedKeys(
        value,
        new Set(["type", "pageOrigin", "tabId"]),
      );
    }
    case "SET_GLOBAL_MONITORING":
      return (
        Object.keys(value).length === 2 &&
        typeof value["enabled"] === "boolean"
      );
    case "SET_ORIGIN_PAUSED":
      return (
        Object.keys(value).length === 3 &&
        typeof value["pageOrigin"] === "string" &&
        isNormalizedPageOrigin(value["pageOrigin"]) &&
        typeof value["paused"] === "boolean"
      );
    case "CLEAR_MONITORING_HISTORY": {
      const scope = value["scope"];
      if (scope === "all") {
        return Object.keys(value).length === 2;
      }
      if (scope === "origin") {
        return (
          Object.keys(value).length === 3 &&
          typeof value["pageOrigin"] === "string" &&
          isNormalizedPageOrigin(value["pageOrigin"])
        );
      }
      return false;
    }
    case "ACTIVATE_TAB_MONITORING": {
      const tabId = value["tabId"];
      return (
        Object.keys(value).length === 2 &&
        typeof tabId === "number" &&
        Number.isInteger(tabId) &&
        tabId >= 0
      );
    }
    case "SYNC_ORIGIN_PERMISSIONS":
      return Object.keys(value).length === 1;
    default:
      return false;
  }
}

function isMonitoringStateSummary(
  value: unknown,
): value is MonitoringStateSummary {
  if (
    !isRecord(value) ||
    !hasOnlyAllowedKeys(value, MONITORING_STATE_SUMMARY_KEYS)
  ) {
    return false;
  }

  const currentOrigin = value["currentOrigin"];
  if (
    currentOrigin !== null &&
    (typeof currentOrigin !== "string" || !isNormalizedPageOrigin(currentOrigin))
  ) {
    return false;
  }

  const latestOriginEvent = value["latestOriginEvent"];
  if (latestOriginEvent !== null && !isFieldEvent(latestOriginEvent)) {
    return false;
  }

  return (
    typeof value["globalEnabled"] === "boolean" &&
    typeof value["status"] === "string" &&
    MONITORING_STATUSES.has(value["status"]) &&
    typeof value["siteAccessMode"] === "string" &&
    SITE_ACCESS_MODES.has(value["siteAccessMode"]) &&
    isNonNegativeFiniteNumber(value["totalEventCount"]) &&
    Number.isInteger(value["totalEventCount"]) &&
    isNonNegativeFiniteNumber(value["originEventCount"]) &&
    Number.isInteger(value["originEventCount"]) &&
    isNonNegativeFiniteNumber(value["droppedEventCount"]) &&
    Number.isInteger(value["droppedEventCount"]) &&
    isOriginArray(value["pausedOrigins"]) &&
    isOriginArray(value["authorizedOrigins"])
  );
}

export function isMonitoringRuntimeResponse(
  value: unknown,
): value is MonitoringRuntimeResponse {
  if (!isRecord(value)) {
    return false;
  }

  if (value["ok"] === false) {
    return (
      hasOnlyAllowedKeys(value, ERROR_RESPONSE_KEYS) &&
      (value["errorCode"] === "INVALID_REQUEST" ||
        value["errorCode"] === "INTERNAL_ERROR") &&
      typeof value["message"] === "string"
    );
  }

  if (value["ok"] !== true) {
    return false;
  }

  switch (value["kind"]) {
    case "EVENTS_RECORDED":
      return (
        hasOnlyAllowedKeys(value, EVENTS_RECORDED_RESPONSE_KEYS) &&
        isNonNegativeFiniteNumber(value["recordedCount"]) &&
        Number.isInteger(value["recordedCount"]) &&
        isNonNegativeFiniteNumber(value["deduplicatedCount"]) &&
        Number.isInteger(value["deduplicatedCount"])
      );
    case "MONITOR_READY_RECORDED":
      return hasOnlyAllowedKeys(value, MONITOR_READY_RESPONSE_KEYS);
    case "MONITOR_STOPPED_RECORDED":
      return hasOnlyAllowedKeys(value, MONITOR_STOPPED_RESPONSE_KEYS);
    case "LIMITATION_RECORDED":
      return (
        hasOnlyAllowedKeys(value, LIMITATION_RECORDED_RESPONSE_KEYS) &&
        typeof value["applied"] === "boolean" &&
        isNonNegativeFiniteNumber(value["totalDroppedEventCount"]) &&
        Number.isInteger(value["totalDroppedEventCount"])
      );
    case "MONITORING_STATE":
      return (
        hasOnlyAllowedKeys(value, MONITORING_STATE_RESPONSE_KEYS) &&
        isMonitoringStateSummary(value["summary"])
      );
    case "HISTORY_CLEARED":
      return (
        hasOnlyAllowedKeys(value, HISTORY_CLEARED_RESPONSE_KEYS) &&
        isNonNegativeFiniteNumber(value["removedCount"]) &&
        Number.isInteger(value["removedCount"])
      );
    case "TAB_ACTIVATED": {
      const tabId = value["tabId"];
      return (
        hasOnlyAllowedKeys(value, TAB_ACTIVATED_RESPONSE_KEYS) &&
        typeof tabId === "number" &&
        Number.isInteger(tabId) &&
        tabId >= 0 &&
        typeof value["pageOrigin"] === "string" &&
        isNormalizedPageOrigin(value["pageOrigin"]) &&
        value["siteAccessMode"] === "active_tab_temporary"
      );
    }
    case "PERMISSIONS_SYNCED":
      return (
        hasOnlyAllowedKeys(value, PERMISSIONS_SYNCED_RESPONSE_KEYS) &&
        isOriginArray(value["authorizedOrigins"])
      );
    default:
      return false;
  }
}

function isTemporaryTabAuthorization(value: unknown): boolean {
  if (!isRecord(value) || !hasOnlyAllowedKeys(value, TEMPORARY_TAB_AUTH_KEYS)) {
    return false;
  }

  const tabId = value["tabId"];
  const pageOrigin = value["pageOrigin"];
  return (
    typeof tabId === "number" &&
    Number.isInteger(tabId) &&
    tabId >= 0 &&
    typeof pageOrigin === "string" &&
    isNormalizedPageOrigin(pageOrigin)
  );
}

export interface LegacySessionMonitoringState {
  readonly activeTabs: readonly SessionMonitoringState["activeTabs"][number][];
}

export function isLegacySessionMonitoringState(
  value: unknown,
): value is LegacySessionMonitoringState {
  if (
    !isRecord(value) ||
    !hasOnlyAllowedKeys(value, LEGACY_SESSION_STATE_KEYS)
  ) {
    return false;
  }

  const activeTabs = value["activeTabs"];
  return (
    Array.isArray(activeTabs) &&
    activeTabs.length <= 1_000 &&
    activeTabs.every(isTemporaryTabAuthorization)
  );
}

export function isSessionMonitoringState(
  value: unknown,
): value is SessionMonitoringState {
  if (!isRecord(value) || !hasOnlyAllowedKeys(value, SESSION_STATE_KEYS)) {
    return false;
  }

  const activeTabs = value["activeTabs"];
  const readyTabs = value["readyTabs"];
  return (
    Array.isArray(activeTabs) &&
    activeTabs.length <= 1_000 &&
    activeTabs.every(isTemporaryTabAuthorization) &&
    Array.isArray(readyTabs) &&
    readyTabs.length <= 1_000 &&
    readyTabs.every(isTemporaryTabAuthorization)
  );
}

export function isExtensionToContentMessage(
  value: unknown,
): value is ExtensionToContentMessage {
  return (
    isRecord(value) &&
    Object.keys(value).length === 1 &&
    value["type"] === "STOP_FIELD_MONITORING"
  );
}
