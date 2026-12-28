import {
  isNormalizedPageOrigin,
  isSyntheticFieldId,
} from "../security/redaction.js";
import {
  MAX_NETWORK_EVENT_BYTES,
  MAX_RECORDED_LIMITATIONS,
  MONITORING_BATCH_MAX_SIZE,
  MONITORING_MAX_EVENTS,
  MONITORING_MAX_NETWORK_EVENTS,
  type ContentFieldBatchMessage,
  type ContentFieldInteraction,
  type ContentNetworkAttempt,
  type ExtensionRuntimeRequest,
  type ExtensionRuntimeResponse,
  type ExtensionToContentMessage,
  type FieldEvent,
  type MonitoringRuntimeRequest,
  type MonitoringRuntimeResponse,
  type MonitoringStateSummary,
  type NetworkEvent,
  type NetworkFrameReadiness,
  type PersistedMonitoringState,
  type RecordedLimitationEntry,
  type SessionMonitoringState,
} from "./types.js";
import {
  MONITORING_STATUSES,
  NETWORK_API_TYPES,
  NETWORK_HTTP_METHODS,
  NETWORK_INSPECTION_STATUSES,
  NETWORK_PAYLOAD_TYPES,
  SITE_ACCESS_MODES,
  getSerializedUtf8Bytes,
  getUtf8ByteLength,
  hasOnlyAllowedKeys,
  isFieldControlKind,
  isFieldInteractionType,
  isFieldSensitivityHint,
  isLimitationsArray,
  isNetworkCoverageFlagsArray,
  isNonNegativeFiniteNumber,
  isOriginArray,
  isPositiveInteger,
  isRecord,
  isSafeEventId,
  isStringArray,
  isSupportedFieldType,
  isValidBodyByteLength,
  isValidDestinationOrigin,
  validRead,
} from "./validation-primitives.js";

export {
  getSerializedUtf8Bytes,
  getUtf8ByteLength,
  isFieldControlKind,
  isFieldInteractionType,
  isFieldSensitivityHint,
  isSafeEventId,
  isSupportedFieldType,
};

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

const M1_PERSISTED_STATE_KEYS: ReadonlySet<string> = new Set([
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
  "maxNetworkEvents",
  "networkEvents",
  "droppedNetworkEventCount",
  "capacityEvictions",
  "legacyNetworkLoss",
]);

const CONTENT_NETWORK_ATTEMPT_KEYS: ReadonlySet<string> = new Set([
  "evidence",
  "eventId",
  "requestApi",
  "method",
  "destinationOrigin",
  "payloadType",
  "bodyByteLength",
  "inspectionStatus",
  "coverageFlags",
  "timestamp",
  "sequence",
]);

const NETWORK_EVENT_KEYS: ReadonlySet<string> = new Set([
  "evidence",
  "eventId",
  "schemaVersion",
  "requestApi",
  "method",
  "destinationOrigin",
  "isThirdParty",
  "payloadType",
  "bodyByteLength",
  "inspectionStatus",
  "trustProvenance",
  "browserObservation",
  "coverageFlags",
  "timestamp",
  "sequence",
  "tabId",
  "frameId",
  "pageOrigin",
]);

const NETWORK_FRAME_READINESS_KEYS: ReadonlySet<string> = new Set([
  "tabId",
  "frameId",
  "pageOrigin",
  "documentId",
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
  "capacityEvictions",
  "legacyNetworkLoss",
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

const M1_SESSION_STATE_KEYS: ReadonlySet<string> = new Set([
  "activeTabs",
  "readyTabs",
]);

const SESSION_STATE_KEYS: ReadonlySet<string> = new Set([
  "activeTabs",
  "readyTabs",
  "readyNetworkFrames",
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
  if (
    !isRecord(value) ||
    !hasOnlyAllowedKeys(value, CONTENT_INTERACTION_KEYS)
  ) {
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
    validRead(value) &&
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

// Cache successful origin checks only within a single snapshot. Page and
// network origins have different permitted schemes and must stay separate.
class SnapshotOrigins {
  private pages = new Set<string>();
  private destinations = new Set<string>();

  page(value: string) {
    if (this.pages.has(value)) return true;
    if (!isNormalizedPageOrigin(value)) return false;
    this.pages.add(value);
    return true;
  }

  destination(value: unknown) {
    if (value === null) return true;
    if (typeof value !== "string") return false;
    if (this.destinations.has(value)) return true;
    if (!isValidDestinationOrigin(value)) return false;
    this.destinations.add(value);
    return true;
  }
}

export function isFieldEvent(value: unknown): value is FieldEvent {
  return validField(value);
}

function validField(value: unknown, origins?: SnapshotOrigins): value is FieldEvent {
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
    validRead(value) &&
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
    (origins ? origins.page(value["pageOrigin"]) : isNormalizedPageOrigin(value["pageOrigin"]))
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

function hasValidPersistedBaseFields(value: Record<string, unknown>, origins?: SnapshotOrigins): boolean {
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
    events.every(event => validField(event, origins))
  );
}

export interface M1PersistedMonitoringState {
  readonly schemaVersion: 1;
  readonly globalEnabled: boolean;
  readonly pausedOrigins: readonly string[];
  readonly authorizedOrigins: readonly string[];
  readonly retentionMs: number;
  readonly maxEvents: number;
  readonly events: readonly FieldEvent[];
  readonly droppedEventCount: number;
  readonly recordedLimitations: readonly RecordedLimitationEntry[];
}

function validEvidence(attempt: Record<string, unknown>): boolean {
  const value = attempt.evidence;
  if (isRecord(value)) {
    // Apply the same invariants to live reports and saved records. Older
    // metadata-only events without an evidence object remain readable.
    if ((attempt.requestApi === "websocket") !== (attempt.method === "SEND") ||
        (attempt.requestApi === "sendBeacon" && attempt.method !== "POST") ||
        (attempt.payloadType === "none" && attempt.bodyByteLength !== 0) ||
        (attempt.requestApi === "xhr" && (attempt.method === "GET" || attempt.method === "HEAD") &&
          attempt.payloadType !== "none")) return false;
    if (attempt.inspectionStatus === "inspected_metadata" &&
        (typeof attempt.payloadType !== "string" ||
         !["none", "text", "json_like", "url_search_params", "form_data"].includes(attempt.payloadType)))
      return false;
    if (value.action !== "unverified" && Array.isArray(attempt.coverageFlags) &&
        attempt.coverageFlags.some(flag => flag === "wrapper_tampered" || flag === "destination_unverified"))
      return false;
    const categories: unknown = value.categories;
    if (categories !== undefined) {
      if (!Array.isArray(categories) || categories.length < 1 || categories.length > 3 ||
          categories[0] !== value.category || new Set(categories).size !== categories.length ||
          !categories.every((c: unknown) => c === "email" || c === "phone" || c === "card") ||
          (categories.includes("card") && value.category !== "card")) return false;
    }
    if (value.sources !== undefined) {
      if (!Array.isArray(categories) || !Array.isArray(value.sources) ||
          categories.length !== value.sources.length) return false;
      const socket = attempt.requestApi === "websocket";
      const hasBody = attempt.payloadType !== "none" && attempt.bodyByteLength !== 0;
      for (const sources of value.sources) {
        if (!Array.isArray(sources) || !sources.length || sources.length > 4 ||
            new Set(sources).size !== sources.length) return false;
        for (const source of sources) {
          if (source === "query" || source === "query_base64") {
            if (socket) return false;
          } else if (source === "message" || source === "message_base64") {
            if (!socket || !hasBody) return false;
          } else if (source === "body" || source === "body_base64") {
            if (socket || !hasBody) return false;
          } else return false;
        }
      }
    }
    if (value.editIds !== undefined) {
      if (!Array.isArray(categories) || !Array.isArray(value.editIds) ||
          value.editIds.length !== categories.length ||
          !value.editIds.every((id: unknown) => id === null || isSafeEventId(id))) return false;
      const known = value.editIds.filter(id => id !== null);
      if (new Set(known).size !== known.length) return false;
    }
    // Uninspected bodies cannot supply a match or an observed inspection result.
    if (attempt.inspectionStatus !== "inspected_metadata" &&
        (value.category !== "none" || value.action !== "unverified")) return false;
    if (!attempt.destinationOrigin && value.action !== "unverified") return false;
    if ((value.category !== "none") !== (value.timing === "before"))
      return false;
    if (value.action === "allowed" || value.action === "cancelled") {
      if (
        !["fetch", "xhr", "sendBeacon"].includes(String(attempt.requestApi)) ||
        !attempt.destinationOrigin ||
        value.category === "none" ||
        attempt.inspectionStatus !== "inspected_metadata" ||
        typeof attempt.method !== "string" ||
        !["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"].includes(
          attempt.method,
        )
      )
        return false;
    }
  }
  return (
    value === undefined ||
    (isRecord(value) &&
      hasOnlyAllowedKeys(value, new Set(["category", "categories", "sources", "editIds", "timing", "action"])) &&
      typeof value.category === "string" &&
      ["email", "phone", "card", "none"].includes(value.category) &&
      typeof value.timing === "string" &&
      ["before", "submit_seen", "unknown"].includes(value.timing) &&
      typeof value.action === "string" &&
      ["observed", "cancelled", "allowed", "unverified"].includes(value.action))
  );
}

export function isContentNetworkAttempt(
  value: unknown,
): value is ContentNetworkAttempt {
  if (
    !isRecord(value) ||
    !hasOnlyAllowedKeys(value, CONTENT_NETWORK_ATTEMPT_KEYS)
  ) {
    return false;
  }

  if (!validEvidence(value)) return false;
  const coverageFlags = value["coverageFlags"];
  if (
    coverageFlags !== undefined &&
    !isNetworkCoverageFlagsArray(coverageFlags)
  ) {
    return false;
  }

  return (
    isSafeEventId(value["eventId"]) &&
    typeof value["requestApi"] === "string" &&
    NETWORK_API_TYPES.has(value["requestApi"]) &&
    typeof value["method"] === "string" &&
    NETWORK_HTTP_METHODS.has(value["method"]) &&
    isValidDestinationOrigin(value["destinationOrigin"]) &&
    typeof value["payloadType"] === "string" &&
    NETWORK_PAYLOAD_TYPES.has(value["payloadType"]) &&
    isValidBodyByteLength(value["bodyByteLength"]) &&
    typeof value["inspectionStatus"] === "string" &&
    NETWORK_INSPECTION_STATUSES.has(value["inspectionStatus"]) &&
    isNonNegativeFiniteNumber(value["timestamp"]) &&
    isPositiveInteger(value["sequence"])
  );
}

export function isNetworkEventStructure(value: unknown): value is NetworkEvent {
  return validNetworkStructure(value);
}

function validNetworkStructure(value: unknown, origins?: SnapshotOrigins): value is NetworkEvent {
  if (!isRecord(value) || !hasOnlyAllowedKeys(value, NETWORK_EVENT_KEYS)) {
    return false;
  }

  if (!validEvidence(value)) return false;
  const coverageFlags = value["coverageFlags"];
  if (
    coverageFlags !== undefined &&
    !isNetworkCoverageFlagsArray(coverageFlags)
  ) {
    return false;
  }

  const isThirdParty = value["isThirdParty"];
  if (value.browserObservation !== undefined && (
    value.browserObservation !== "onBeforeRequest" ||
    !isRecord(value.evidence) || value.evidence.category === "none" ||
    typeof value.frameId !== "number" || value.frameId < 0 ||
    !["observed", "allowed"].includes(String(value.evidence.action)) ||
    value.requestApi === "websocket" || value.method === "OTHER" ||
    value.method === "SEND" || value.method === "OPTIONS" ||
    typeof value.destinationOrigin !== "string" || !isNormalizedPageOrigin(value.destinationOrigin) ||
    (Array.isArray(coverageFlags) && coverageFlags.includes("wrapper_tampered"))
  )) return false;
  if (typeof isThirdParty !== "boolean" && isThirdParty !== "unknown") {
    return false;
  }

  const tabId = value["tabId"];
  const frameId = value["frameId"];

  return (
    isSafeEventId(value["eventId"]) &&
    value["schemaVersion"] === 1 &&
    typeof value["requestApi"] === "string" &&
    NETWORK_API_TYPES.has(value["requestApi"]) &&
    typeof value["method"] === "string" &&
    NETWORK_HTTP_METHODS.has(value["method"]) &&
    (origins ? origins.destination(value["destinationOrigin"]) : isValidDestinationOrigin(value["destinationOrigin"])) &&
    typeof value["payloadType"] === "string" &&
    NETWORK_PAYLOAD_TYPES.has(value["payloadType"]) &&
    isValidBodyByteLength(value["bodyByteLength"]) &&
    typeof value["inspectionStatus"] === "string" &&
    NETWORK_INSPECTION_STATUSES.has(value["inspectionStatus"]) &&
    value["trustProvenance"] === "main_world_untrusted_page_telemetry" &&
    isNonNegativeFiniteNumber(value["timestamp"]) &&
    isPositiveInteger(value["sequence"]) &&
    typeof tabId === "number" &&
    Number.isInteger(tabId) &&
    tabId >= 0 &&
    typeof frameId === "number" &&
    Number.isInteger(frameId) &&
    frameId >= -1 &&
    typeof value["pageOrigin"] === "string" &&
    (origins ? origins.page(value["pageOrigin"]) : isNormalizedPageOrigin(value["pageOrigin"]))
  );
}

export function isNetworkEvent(value: unknown): value is NetworkEvent {
  return validNetworkEvent(value);
}

function validNetworkEvent(value: unknown, origins?: SnapshotOrigins): value is NetworkEvent {
  return (
    validNetworkStructure(value, origins) &&
    getSerializedUtf8Bytes(value) <= MAX_NETWORK_EVENT_BYTES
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

export function isM1PersistedMonitoringState(
  value: unknown,
): value is M1PersistedMonitoringState {
  if (!isRecord(value) || !hasOnlyAllowedKeys(value, M1_PERSISTED_STATE_KEYS)) {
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

function validLossCounts(value: Record<string, unknown>) {
  return ["capacityEvictions", "legacyNetworkLoss"].every(key =>
    value[key] === undefined || (isNonNegativeFiniteNumber(value[key]) && Number.isSafeInteger(value[key])));
}

export function isPersistedMonitoringState(
  value: unknown,
): value is PersistedMonitoringState {
  if (!isRecord(value) || !hasOnlyAllowedKeys(value, PERSISTED_STATE_KEYS)) {
    return false;
  }

  const origins = new SnapshotOrigins();
  const droppedEventCount = value["droppedEventCount"];
  const recordedLimitations = value["recordedLimitations"];
  const maxNetworkEvents = value["maxNetworkEvents"];
  const networkEvents = value["networkEvents"];
  const droppedNetworkEventCount = value["droppedNetworkEventCount"];

  return (
    hasValidPersistedBaseFields(value, origins) &&
    isNonNegativeFiniteNumber(droppedEventCount) &&
    Number.isInteger(droppedEventCount) &&
    Array.isArray(recordedLimitations) &&
    recordedLimitations.length <= MAX_RECORDED_LIMITATIONS &&
    recordedLimitations.every(isRecordedLimitationEntry) &&
    isPositiveInteger(maxNetworkEvents) &&
    maxNetworkEvents <= MONITORING_MAX_NETWORK_EVENTS &&
    Array.isArray(networkEvents) &&
    networkEvents.length <= maxNetworkEvents &&
    networkEvents.every(event => validNetworkEvent(event, origins)) &&
    validLossCounts(value) &&
    isNonNegativeFiniteNumber(droppedNetworkEventCount) &&
    Number.isInteger(droppedNetworkEventCount)
  );
}

/**
 * Recovers a partially migrated M1/M2 persisted object when all present M1 base
 * fields are valid and no unknown/unsafe keys exist, safely initializing missing
 * M2 fields and stripping any malformed network event entries.
 * Returns null if M1 base data or field types are invalid/corrupted.
 */
export function recoverPartialPersistedMonitoringState(
  value: unknown,
): PersistedMonitoringState | null {
  if (!isRecord(value) || !hasOnlyAllowedKeys(value, PERSISTED_STATE_KEYS)) {
    return null;
  }

  if (!hasValidPersistedBaseFields(value)) {
    return null;
  }

  const rawDroppedEventCount = value["droppedEventCount"];
  let droppedEventCount = 0;
  if (rawDroppedEventCount !== undefined) {
    if (
      !isNonNegativeFiniteNumber(rawDroppedEventCount) ||
      !Number.isInteger(rawDroppedEventCount)
    ) {
      return null;
    }
    droppedEventCount = rawDroppedEventCount;
  }

  const rawLimitations = value["recordedLimitations"];
  let recordedLimitations: readonly RecordedLimitationEntry[] = [];
  if (rawLimitations !== undefined) {
    if (
      !Array.isArray(rawLimitations) ||
      rawLimitations.length > MAX_RECORDED_LIMITATIONS ||
      !rawLimitations.every(isRecordedLimitationEntry)
    ) {
      return null;
    }
    recordedLimitations = rawLimitations;
  }

  const rawMaxNetworkEvents = value["maxNetworkEvents"];
  let maxNetworkEvents = MONITORING_MAX_NETWORK_EVENTS;
  if (rawMaxNetworkEvents !== undefined) {
    if (
      !isPositiveInteger(rawMaxNetworkEvents) ||
      rawMaxNetworkEvents > MONITORING_MAX_NETWORK_EVENTS
    ) {
      return null;
    }
    maxNetworkEvents = rawMaxNetworkEvents;
  }

  if (!validLossCounts(value)) return null;
  const rawDroppedNetworkCount = value["droppedNetworkEventCount"];
  let droppedNetworkEventCount = 0;
  if (rawDroppedNetworkCount !== undefined) {
    if (
      !isNonNegativeFiniteNumber(rawDroppedNetworkCount) ||
      !Number.isInteger(rawDroppedNetworkCount)
    ) {
      return null;
    }
    if (value.capacityEvictions !== undefined) droppedNetworkEventCount = rawDroppedNetworkCount;
  }

  const rawNetworkEvents = value["networkEvents"];
  let networkEvents: NetworkEvent[] = [];
  if (rawNetworkEvents !== undefined) {
    if (!Array.isArray(rawNetworkEvents)) {
      return null;
    }
    const validNetwork = rawNetworkEvents.filter(isNetworkEvent);
    droppedNetworkEventCount += rawNetworkEvents.length - validNetwork.length;
    networkEvents = validNetwork;
  }

  return {
    schemaVersion: 1,
    globalEnabled: value["globalEnabled"] as boolean,
    pausedOrigins: value["pausedOrigins"] as readonly string[],
    authorizedOrigins: value["authorizedOrigins"] as readonly string[],
    retentionMs: value["retentionMs"] as number,
    maxEvents: value["maxEvents"] as number,
    events: value["events"] as readonly FieldEvent[],
    droppedEventCount,
    recordedLimitations,
    maxNetworkEvents,
    networkEvents,
    capacityEvictions: Number(value.capacityEvictions ?? 0),
    legacyNetworkLoss: Number(value.legacyNetworkLoss ??
      (value.capacityEvictions === undefined ? rawDroppedNetworkCount ?? 0 : 0)),
    droppedNetworkEventCount,
  };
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
        Object.keys(value).length === 2 && typeof value["enabled"] === "boolean"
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
    (typeof currentOrigin !== "string" ||
      !isNormalizedPageOrigin(currentOrigin))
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
    validLossCounts(value) &&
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

export function isNetworkFrameReadiness(
  value: unknown,
): value is NetworkFrameReadiness {
  if (
    !isRecord(value) ||
    !hasOnlyAllowedKeys(value, NETWORK_FRAME_READINESS_KEYS) ||
    (value.documentId !== undefined && !isSafeEventId(value.documentId))
  ) {
    return false;
  }

  const tabId = value["tabId"];
  const frameId = value["frameId"];
  const pageOrigin = value["pageOrigin"];
  return (
    typeof tabId === "number" &&
    Number.isInteger(tabId) &&
    tabId >= 0 &&
    typeof frameId === "number" &&
    Number.isInteger(frameId) &&
    frameId >= 0 &&
    typeof pageOrigin === "string" &&
    isNormalizedPageOrigin(pageOrigin)
  );
}

export interface LegacySessionMonitoringState {
  readonly activeTabs: readonly SessionMonitoringState["activeTabs"][number][];
}

export interface M1SessionMonitoringState {
  readonly activeTabs: readonly SessionMonitoringState["activeTabs"][number][];
  readonly readyTabs: readonly SessionMonitoringState["readyTabs"][number][];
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

export function isM1SessionMonitoringState(
  value: unknown,
): value is M1SessionMonitoringState {
  if (!isRecord(value) || !hasOnlyAllowedKeys(value, M1_SESSION_STATE_KEYS)) {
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

export function isSessionMonitoringState(
  value: unknown,
): value is SessionMonitoringState {
  if (!isRecord(value) || !hasOnlyAllowedKeys(value, SESSION_STATE_KEYS)) {
    return false;
  }

  const activeTabs = value["activeTabs"];
  const readyTabs = value["readyTabs"];
  const readyNetworkFrames = value["readyNetworkFrames"];
  return (
    Array.isArray(activeTabs) &&
    activeTabs.length <= 1_000 &&
    activeTabs.every(isTemporaryTabAuthorization) &&
    Array.isArray(readyTabs) &&
    readyTabs.length <= 1_000 &&
    readyTabs.every(isTemporaryTabAuthorization) &&
    Array.isArray(readyNetworkFrames) &&
    readyNetworkFrames.length <= 2_000 &&
    readyNetworkFrames.every(isNetworkFrameReadiness)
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
