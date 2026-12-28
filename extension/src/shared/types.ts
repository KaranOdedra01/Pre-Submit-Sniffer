export type ExtensionRuntimeRequest = {
  readonly type: "GET_EXTENSION_STATUS";
};

export interface ExtensionStatusSnapshot {
  readonly ok: true;
  readonly extensionName: string;
  readonly extensionVersion: string;
  readonly serviceWorkerStartedAt: number;
  readonly permissionsDeclared: readonly string[];
}

export interface ExtensionErrorResponse {
  readonly ok: false;
  readonly errorCode: "INVALID_REQUEST" | "INTERNAL_ERROR";
  readonly message: string;
}

export type ExtensionRuntimeResponse =
  | ExtensionStatusSnapshot
  | ExtensionErrorResponse;

// --- M1 Field Monitoring Shared Contracts (WS1) ---

export const MONITORING_MAX_EVENTS = 500;
export const MONITORING_MAX_NETWORK_EVENTS = 500;
export const MONITORING_DEFAULT_RETENTION_MS = 24 * 60 * 60 * 1000;
export const MONITORING_MAX_FUTURE_SKEW_MS = 60 * 1000;
export const MONITORING_BATCH_MAX_SIZE = 50;
export const CONTENT_QUEUE_MAX_SIZE = 200;
export const LIMITATION_RETRY_TTL_MS = 5 * 60 * 1000;
export const MAX_RECORDED_LIMITATIONS = 500;
export const PAGEHIDE_FLUSH_BUDGET_MS = 250;
export const MIN_BATCH_ATTEMPT_BUDGET_MS = 25;
export const MAX_NETWORK_EVENT_BYTES = 1024;
export const MAX_PERSISTED_STATE_BYTES = 1_048_576;
export const MAX_DESTINATION_ORIGIN_LENGTH = 512;

export type FieldControlKind =
  | "input"
  | "textarea"
  | "select"
  | "contenteditable"
  | "form";

export type FieldInteractionType =
  | "script_read"
  | "focus"
  | "input"
  | "change"
  | "blur"
  | "submit";

export type FieldSensitivityHint =
  | "password"
  | "email"
  | "tel"
  | "card_like"
  | "text_or_other"
  | "unknown";

export type SupportedFieldType =
  | "text"
  | "password"
  | "email"
  | "tel"
  | "number"
  | "search"
  | "url"
  | "date"
  | "datetime-local"
  | "month"
  | "week"
  | "time"
  | "checkbox"
  | "radio"
  | "file"
  | "hidden"
  | "textarea"
  | "select-one"
  | "select-multiple"
  | "contenteditable"
  | "form"
  | "other";

export type FieldLimitationCode =
  | "closed_shadow_dom_unobserved"
  | "missing_frame_id"
  | "event_queue_overflow";

/**
 * Metadata-only interaction emitted by the isolated-world content script.
 * Intentionally omits tabId, frameId, pageOrigin, values, labels, and raw HTML attributes.
 */
export interface ContentFieldInteraction {
  readonly eventId: string;
  readonly fieldId: string;
  readonly controlKind: FieldControlKind;
  readonly fieldType: SupportedFieldType;
  readonly sensitivityHint: FieldSensitivityHint;
  readonly eventType: FieldInteractionType;
  readonly inShadowDom: boolean;
  readonly timestamp: number;
  readonly sequence: number;
  readonly limitations?: readonly FieldLimitationCode[];
}

export interface ContentFieldBatchMessage {
  readonly type: "RECORD_FIELD_INTERACTIONS";
  readonly interactions: readonly ContentFieldInteraction[];
}

/**
 * Authoritative metadata-only field event persisted by the service worker.
 * tabId, frameId, and pageOrigin are derived exclusively from Chrome sender metadata.
 */
export interface FieldEvent {
  readonly eventId: string;
  readonly schemaVersion: 1;
  readonly fieldId: string;
  readonly controlKind: FieldControlKind;
  readonly fieldType: SupportedFieldType;
  readonly sensitivityHint: FieldSensitivityHint;
  readonly eventType: FieldInteractionType;
  readonly inShadowDom: boolean;
  readonly timestamp: number;
  readonly sequence: number;
  readonly tabId: number;
  readonly frameId: number;
  readonly pageOrigin: string;
  readonly limitations?: readonly FieldLimitationCode[];
}

export type SiteAccessMode =
  | "none"
  | "active_tab_temporary"
  | "persistent_origin";

export type MonitoringStatus = "active" | "paused" | "unavailable";

export interface RecordedLimitationEntry {
  readonly limitationId: string;
  readonly timestamp: number;
}

export interface PersistedMonitoringState {
  readonly schemaVersion: 1;
  readonly globalEnabled: boolean;
  readonly pausedOrigins: readonly string[];
  readonly authorizedOrigins: readonly string[];
  readonly retentionMs: number;
  readonly maxEvents: number;
  readonly events: readonly FieldEvent[];
  readonly droppedEventCount: number;
  readonly recordedLimitations: readonly RecordedLimitationEntry[];
  readonly maxNetworkEvents: number;
  readonly networkEvents: readonly NetworkEvent[];
  readonly droppedNetworkEventCount: number;
  readonly capacityEvictions?: number;
  readonly legacyNetworkLoss?: number;
}

export interface TemporaryTabAuthorization {
  readonly tabId: number;
  readonly pageOrigin: string;
}

export interface NetworkFrameReadiness {
  readonly tabId: number;
  readonly frameId: number;
  readonly pageOrigin: string;
  readonly documentId?: string;
}

export interface SessionMonitoringState {
  readonly activeTabs: readonly TemporaryTabAuthorization[];
  readonly readyTabs: readonly TemporaryTabAuthorization[];
  readonly readyNetworkFrames: readonly NetworkFrameReadiness[];
}

// --- M2 Network Instrumentation Contracts (WS1) ---

export type NetworkApiType = "fetch" | "xhr" | "sendBeacon" | "websocket";

export type NetworkHttpMethod =
  | "GET"
  | "POST"
  | "PUT"
  | "PATCH"
  | "DELETE"
  | "HEAD"
  | "OPTIONS"
  | "SEND"
  | "OTHER";

export type NetworkPayloadType =
  | "none"
  | "text"
  | "json_like"
  | "url_search_params"
  | "form_data"
  | "array_buffer"
  | "blob"
  | "readable_stream"
  | "unsupported";

export type NetworkInspectionStatus =
  | "inspected_metadata"
  | "uninspected_stream"
  | "uninspected_binary"
  | "uninspected_locked"
  | "uninspected_opaque"
  | "uninspected_error";

export type NetworkCoverageFlag =
  | "late_injection"
  | "wrapper_tampered"
  | "early_buffer_overflow"
  | "bridge_handshake_timeout"
  | "destination_unverified"
  | "missing_frame_id";

export type NetworkThirdPartyStatus = boolean | "unknown";

export type NetworkTrustProvenance = "main_world_untrusted_page_telemetry";

/**
 * Metadata-only outgoing network attempt emitted across page instrumentation boundaries.
 * Intentionally omits raw bodies, headers, JSON/FormData/URLSearchParams keys, paths,
 * queries, credentials, and browser attribution fields.
 */
export type MatchCategory = "email" | "phone" | "card";
export type MatchSource = "body" | "query" | "message" | "body_base64" | "query_base64" | "message_base64";
export interface MatchEvidence {
  readonly category: MatchCategory | "none";
  readonly categories?: readonly MatchCategory[];
  // Parallel to categories. Older reports lack location metadata.
  readonly sources?: readonly (readonly MatchSource[])[];
  // Assigned only in the isolated world. Null means multiple plausible edits.
  readonly editIds?: readonly (string | null)[];
  readonly timing: "before" | "submit_seen" | "unknown";
  readonly action: "observed" | "cancelled" | "allowed" | "unverified";
}

export interface ContentNetworkAttempt {
  readonly evidence?: MatchEvidence;
  readonly eventId: string;
  readonly requestApi: NetworkApiType;
  readonly method: NetworkHttpMethod;
  readonly destinationOrigin: string | null;
  readonly payloadType: NetworkPayloadType;
  readonly bodyByteLength: number | null;
  readonly inspectionStatus: NetworkInspectionStatus;
  readonly coverageFlags?: readonly NetworkCoverageFlag[];
  readonly timestamp: number;
  readonly sequence: number;
}

/**
 * Authoritative persisted network metadata event.
 * tabId, frameId, pageOrigin, and isThirdParty are derived exclusively from Chrome
 * sender metadata; trustProvenance records that request interception came from
 * untrusted MAIN-world page telemetry.
 */
export interface NetworkEvent {
  readonly browserObservation?: "onBeforeRequest";
  readonly evidence?: MatchEvidence;
  readonly eventId: string;
  readonly schemaVersion: 1;
  readonly requestApi: NetworkApiType;
  readonly method: NetworkHttpMethod;
  readonly destinationOrigin: string | null;
  readonly isThirdParty: NetworkThirdPartyStatus;
  readonly payloadType: NetworkPayloadType;
  readonly bodyByteLength: number | null;
  readonly inspectionStatus: NetworkInspectionStatus;
  readonly trustProvenance: NetworkTrustProvenance;
  readonly coverageFlags?: readonly NetworkCoverageFlag[];
  readonly timestamp: number;
  readonly sequence: number;
  readonly tabId: number;
  readonly frameId: number;
  readonly pageOrigin: string;
}

export interface MonitoringStateSummary {
  readonly globalEnabled: boolean;
  readonly status: MonitoringStatus;
  readonly siteAccessMode: SiteAccessMode;
  readonly currentOrigin: string | null;
  readonly totalEventCount: number;
  readonly originEventCount: number;
  readonly droppedEventCount: number;
  readonly capacityEvictions?: number;
  readonly legacyNetworkLoss?: number;
  readonly latestOriginEvent: FieldEvent | null;
  readonly pausedOrigins: readonly string[];
  readonly authorizedOrigins: readonly string[];
}

export type MonitoringRuntimeRequest =
  | ContentFieldBatchMessage
  | {
      readonly type: "FIELD_MONITOR_READY";
    }
  | {
      readonly type: "FIELD_MONITOR_STOPPED";
    }
  | {
      readonly type: "RECORD_MONITORING_LIMITATION";
      readonly limitationId: string;
      readonly limitation: "event_queue_overflow";
      readonly droppedCount: number;
      readonly timestamp: number;
    }
  | {
      readonly type: "GET_MONITORING_STATE";
      readonly pageOrigin?: string;
      readonly tabId?: number;
    }
  | {
      readonly type: "SET_GLOBAL_MONITORING";
      readonly enabled: boolean;
    }
  | {
      readonly type: "SET_ORIGIN_PAUSED";
      readonly pageOrigin: string;
      readonly paused: boolean;
    }
  | {
      readonly type: "CLEAR_MONITORING_HISTORY";
      readonly scope: "all" | "origin";
      readonly pageOrigin?: string;
    }
  | {
      readonly type: "ACTIVATE_TAB_MONITORING";
      readonly tabId: number;
    }
  | {
      readonly type: "SYNC_ORIGIN_PERMISSIONS";
    };

export type MonitoringRuntimeResponse =
  | {
      readonly ok: true;
      readonly kind: "EVENTS_RECORDED";
      readonly recordedCount: number;
      readonly deduplicatedCount: number;
    }
  | {
      readonly ok: true;
      readonly kind: "MONITOR_READY_RECORDED";
    }
  | {
      readonly ok: true;
      readonly kind: "MONITOR_STOPPED_RECORDED";
    }
  | {
      readonly ok: true;
      readonly kind: "LIMITATION_RECORDED";
      readonly applied: boolean;
      readonly totalDroppedEventCount: number;
    }
  | {
      readonly ok: true;
      readonly kind: "MONITORING_STATE";
      readonly summary: MonitoringStateSummary;
    }
  | {
      readonly ok: true;
      readonly kind: "HISTORY_CLEARED";
      readonly removedCount: number;
    }
  | {
      readonly ok: true;
      readonly kind: "TAB_ACTIVATED";
      readonly tabId: number;
      readonly pageOrigin: string;
      readonly siteAccessMode: "active_tab_temporary";
    }
  | {
      readonly ok: true;
      readonly kind: "PERMISSIONS_SYNCED";
      readonly authorizedOrigins: readonly string[];
    }
  | ExtensionErrorResponse;

export type ExtensionToContentMessage = {
  readonly type: "STOP_FIELD_MONITORING";
};
