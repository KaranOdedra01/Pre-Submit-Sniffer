import { describe, expect, it } from "vitest";
import { normalizeContentInteractionsFromSender } from "../extension/src/shared/field-event-normalizer.js";
import {
  MAX_NETWORK_EVENT_BYTES,
  MONITORING_BATCH_MAX_SIZE,
  MONITORING_MAX_EVENTS,
  MONITORING_MAX_FUTURE_SKEW_MS,
  MONITORING_MAX_NETWORK_EVENTS,
} from "../extension/src/shared/types.js";
import {
  getSerializedUtf8Bytes,
  getUtf8ByteLength,
  isContentFieldBatchMessage,
  isContentFieldInteraction,
  isContentNetworkAttempt,
  isExtensionToContentMessage,
  isFieldEvent,
  isLegacyPersistedMonitoringState,
  isLegacySessionMonitoringState,
  isM1PersistedMonitoringState,
  isM1SessionMonitoringState,
  isMonitoringRuntimeRequest,
  isMonitoringRuntimeResponse,
  isNetworkEvent,
  isNetworkFrameReadiness,
  isPersistedMonitoringState,
  isSessionMonitoringState,
  recoverPartialPersistedMonitoringState,
} from "../extension/src/shared/validation.js";

function makeSenderTab(
  overrides: {
    readonly id?: number;
    readonly incognito?: boolean;
    readonly url?: string;
  } = {},
): chrome.tabs.Tab {
  return {
    index: 0,
    pinned: false,
    highlighted: false,
    windowId: 1,
    active: true,
    incognito: false,
    discarded: false,
    autoDiscardable: true,
    frozen: false,
    groupId: -1,
    ...overrides,
  } as chrome.tabs.Tab;
}

function makeInteraction(overrides: Record<string, unknown> = {}) {
  return {
    eventId: "evt_00000001",
    fieldId: "f_1",
    controlKind: "input",
    fieldType: "email",
    sensitivityHint: "email",
    eventType: "input",
    inShadowDom: false,
    timestamp: 1_700_000_000_000,
    sequence: 1,
    ...overrides,
  };
}

describe("WS1 field contracts, validation, and sender normalization", () => {
  it("accepts valid content field interactions and batches without dropping events", () => {
    const batch = {
      type: "RECORD_FIELD_INTERACTIONS",
      interactions: [
        makeInteraction({ eventId: "evt_00000001", eventType: "focus", sequence: 1 }),
        makeInteraction({ eventId: "evt_00000002", eventType: "input", sequence: 2 }),
        makeInteraction({ eventId: "evt_00000003", eventType: "blur", sequence: 3 }),
      ],
    };

    expect(isContentFieldBatchMessage(batch)).toBe(true);
    expect(isMonitoringRuntimeRequest(batch)).toBe(true);

    const result = normalizeContentInteractionsFromSender(batch, {
      id: "ext-id",
      tab: makeSenderTab({
        id: 12,
        url: "https://shop.example/checkout?secret=123#frag",
      }),
      frameId: 0,
      origin: "https://shop.example",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error("Expected normalization to succeed");
    }
    expect(result.events).toHaveLength(3);
    expect(result.events[0]).toEqual({
      eventId: "evt_00000001",
      schemaVersion: 1,
      fieldId: "f_1",
      controlKind: "input",
      fieldType: "email",
      sensitivityHint: "email",
      eventType: "focus",
      inShadowDom: false,
      timestamp: 1_700_000_000_000,
      sequence: 1,
      tabId: 12,
      frameId: 0,
      pageOrigin: "https://shop.example",
    });
    expect(isFieldEvent(result.events[0])).toBe(true);
  });

  it("rejects raw values, raw HTML attributes, or spoofed origin/tab properties in content interactions", () => {
    expect(isContentFieldInteraction(makeInteraction({ value: "secret@test.com" }))).toBe(
      false,
    );
    expect(
      isContentFieldInteraction(
        makeInteraction({ pageOrigin: "https://spoofed.example" }),
      ),
    ).toBe(false);
    expect(isContentFieldInteraction(makeInteraction({ tabId: 99 }))).toBe(false);
    expect(isContentFieldInteraction(makeInteraction({ fieldId: "raw_email_input" }))).toBe(
      false,
    );
    expect(isContentFieldInteraction(makeInteraction({ fieldType: "arbitrary-text" }))).toBe(
      false,
    );
    for (const forbiddenKey of ["html", "textContent", "cookies", "label"]) {
      expect(
        isContentFieldInteraction(makeInteraction({ [forbiddenKey]: "bad" })),
      ).toBe(false);
    }
    expect(
      isContentFieldInteraction(
        makeInteraction({
          limitations: [
            "closed_shadow_dom_unobserved",
            "closed_shadow_dom_unobserved",
          ],
        }),
      ),
    ).toBe(false);
  });

  it("rejects empty or oversized interaction batches", () => {
    expect(
      isContentFieldBatchMessage({
        type: "RECORD_FIELD_INTERACTIONS",
        interactions: [],
      }),
    ).toBe(false);

    const oversized = Array.from(
      { length: MONITORING_BATCH_MAX_SIZE + 1 },
      (_, idx) =>
        makeInteraction({
          eventId: `evt_000000_${String(idx)}`,
          sequence: idx + 1,
        }),
    );
    expect(
      isContentFieldBatchMessage({
        type: "RECORD_FIELD_INTERACTIONS",
        interactions: oversized,
      }),
    ).toBe(false);
  });

  it("rejects incognito tabs, missing tab IDs, and restricted sender origins", () => {
    const batch = {
      type: "RECORD_FIELD_INTERACTIONS",
      interactions: [makeInteraction()],
    };

    const incognitoResult = normalizeContentInteractionsFromSender(batch, {
      id: "ext-id",
      tab: makeSenderTab({ id: 5, incognito: true }),
      origin: "https://example.com",
      frameId: 0,
    });
    expect(incognitoResult).toEqual({
      ok: false,
      reason: "INCOGNITO_DISABLED",
      message: "Incognito monitoring is disabled.",
    });

    const missingTabResult = normalizeContentInteractionsFromSender(batch, {
      id: "ext-id",
      origin: "https://example.com",
      frameId: 0,
    });
    expect(missingTabResult.ok).toBe(false);
    if (!missingTabResult.ok) {
      expect(missingTabResult.reason).toBe("MISSING_TAB_ID");
    }

    for (const badTabId of [-1, 1.5]) {
      const invalidTabResult = normalizeContentInteractionsFromSender(batch, {
        id: "ext-id",
        tab: makeSenderTab({ id: badTabId }),
        origin: "https://example.com",
        frameId: 0,
      });
      expect(invalidTabResult.ok).toBe(false);
      if (!invalidTabResult.ok) {
        expect(invalidTabResult.reason).toBe("MISSING_TAB_ID");
      }
    }

    const opaqueOriginResult = normalizeContentInteractionsFromSender(batch, {
      id: "ext-id",
      tab: makeSenderTab({ id: 5, url: "https://example.com/valid" }),
      origin: "null",
      frameId: 0,
    });
    expect(opaqueOriginResult.ok).toBe(false);
    if (!opaqueOriginResult.ok) {
      expect(opaqueOriginResult.reason).toBe("RESTRICTED_ORIGIN");
    }

    const subframeFallbackBlocked = normalizeContentInteractionsFromSender(
      batch,
      {
        id: "ext-id",
        tab: makeSenderTab({ id: 5, url: "https://example.com/top" }),
        frameId: 2,
      },
    );
    expect(subframeFallbackBlocked.ok).toBe(false);
    if (!subframeFallbackBlocked.ok) {
      expect(subframeFallbackBlocked.reason).toBe("RESTRICTED_ORIGIN");
    }

    const topLevelFallbackAllowed = normalizeContentInteractionsFromSender(
      batch,
      {
        id: "ext-id",
        tab: makeSenderTab({ id: 5, url: "https://example.com/top?secret=1" }),
        frameId: 0,
      },
    );
    expect(topLevelFallbackAllowed.ok).toBe(true);
    if (topLevelFallbackAllowed.ok) {
      expect(topLevelFallbackAllowed.events[0]?.pageOrigin).toBe(
        "https://example.com",
      );
    }

    const restrictedResult = normalizeContentInteractionsFromSender(batch, {
      id: "ext-id",
      tab: makeSenderTab({ id: 5 }),
      origin: "chrome://settings",
      frameId: 0,
    });
    expect(restrictedResult.ok).toBe(false);
    if (!restrictedResult.ok) {
      expect(restrictedResult.reason).toBe("RESTRICTED_ORIGIN");
    }
  });

  it("handles invalid frameIds safely and rejects far-future timestamps", () => {
    const now = 1_700_000_000_000;
    const batch = {
      type: "RECORD_FIELD_INTERACTIONS",
      interactions: [makeInteraction({ inShadowDom: true, timestamp: now })],
    };

    for (const invalidFrameId of [undefined, -2, 1.5]) {
      const sender: chrome.runtime.MessageSender = {
        id: "ext-id",
        tab: makeSenderTab({ id: 7 }),
        url: "https://example.com/form?token=secret",
      };
      if (invalidFrameId !== undefined) {
        sender.frameId = invalidFrameId;
      }
      const result = normalizeContentInteractionsFromSender(batch, sender, now);

      expect(result.ok).toBe(true);
      if (!result.ok) {
        throw new Error("Expected success");
      }
      expect(result.events[0]?.frameId).toBe(-1);
      expect(result.events[0]?.pageOrigin).toBe("https://example.com");
      expect(result.events[0]?.limitations).toEqual(["missing_frame_id"]);
    }

    for (const futureTimestamp of [
      now + MONITORING_MAX_FUTURE_SKEW_MS + 1,
      Number.MAX_SAFE_INTEGER,
    ]) {
      const futureBatch = {
        type: "RECORD_FIELD_INTERACTIONS",
        interactions: [makeInteraction({ timestamp: futureTimestamp })],
      };
      const futureResult = normalizeContentInteractionsFromSender(
        futureBatch,
        {
          id: "ext-id",
          tab: makeSenderTab({ id: 7 }),
          origin: "https://example.com",
          frameId: 0,
        },
        now,
      );
      expect(futureResult.ok).toBe(false);
      if (!futureResult.ok) {
        expect(futureResult.reason).toBe("INVALID_PAYLOAD");
      }
    }
  });

  it("validates M1 control requests and responses while rejecting unredacted origins", () => {
    expect(
      isMonitoringRuntimeRequest({
        type: "SET_ORIGIN_PAUSED",
        pageOrigin: "https://example.com",
        paused: true,
      }),
    ).toBe(true);

    expect(
      isMonitoringRuntimeRequest({
        type: "SET_ORIGIN_PAUSED",
        pageOrigin: "https://example.com/path?x=1",
        paused: true,
      }),
    ).toBe(false);

    expect(
      isMonitoringRuntimeRequest({
        type: "CLEAR_MONITORING_HISTORY",
        scope: "origin",
        pageOrigin: "https://example.com",
      }),
    ).toBe(true);

    expect(
      isMonitoringRuntimeRequest({
        type: "CLEAR_MONITORING_HISTORY",
        scope: "origin",
      }),
    ).toBe(false);

    expect(
      isMonitoringRuntimeResponse({
        ok: true,
        kind: "MONITORING_STATE",
        summary: {
          globalEnabled: true,
          status: "active",
          siteAccessMode: "active_tab_temporary",
          currentOrigin: "https://example.com",
          totalEventCount: 1,
          originEventCount: 1,
          droppedEventCount: 0,
          latestOriginEvent: null,
          pausedOrigins: [],
          authorizedOrigins: [],
        },
      }),
    ).toBe(true);

    expect(
      isMonitoringRuntimeResponse({
        ok: true,
        kind: "MONITORING_STATE",
        summary: {
          globalEnabled: true,
          status: "active",
          siteAccessMode: "invalid_mode",
          currentOrigin: null,
          totalEventCount: 0,
          originEventCount: 0,
          droppedEventCount: 0,
          latestOriginEvent: null,
          pausedOrigins: [],
          authorizedOrigins: [],
        },
      }),
    ).toBe(false);

    expect(
      isMonitoringRuntimeRequest({
        type: "GET_MONITORING_STATE",
        pageOrigin: "https://example.com",
      }),
    ).toBe(true);
    expect(
      isMonitoringRuntimeRequest({
        type: "GET_MONITORING_STATE",
        extra: "forbidden",
      }),
    ).toBe(false);
    expect(
      isMonitoringRuntimeRequest({
        type: "SET_GLOBAL_MONITORING",
        enabled: true,
      }),
    ).toBe(true);
    expect(
      isMonitoringRuntimeRequest({
        type: "SET_GLOBAL_MONITORING",
        enabled: "yes",
      }),
    ).toBe(false);

    expect(
      isMonitoringRuntimeResponse({
        ok: true,
        kind: "EVENTS_RECORDED",
        recordedCount: 2,
        deduplicatedCount: 1,
      }),
    ).toBe(true);
    expect(
      isMonitoringRuntimeResponse({
        ok: true,
        kind: "EVENTS_RECORDED",
        recordedCount: 2,
        deduplicatedCount: 1,
        extra: "leak",
      }),
    ).toBe(false);

    expect(
      isMonitoringRuntimeResponse({
        ok: true,
        kind: "HISTORY_CLEARED",
        removedCount: 3,
      }),
    ).toBe(true);
    expect(
      isMonitoringRuntimeResponse({
        ok: true,
        kind: "HISTORY_CLEARED",
        removedCount: 3,
        extra: true,
      }),
    ).toBe(false);

    expect(
      isMonitoringRuntimeResponse({
        ok: false,
        errorCode: "INVALID_REQUEST",
        message: "Bad request.",
      }),
    ).toBe(true);
    expect(
      isMonitoringRuntimeResponse({
        ok: false,
        errorCode: "INVALID_REQUEST",
        message: "Bad request.",
        extra: "secret",
      }),
    ).toBe(false);

    expect(
      isMonitoringRuntimeResponse({
        ok: true,
        kind: "MONITORING_STATE",
        summary: {
          globalEnabled: true,
          status: "active",
          siteAccessMode: "active_tab_temporary",
          currentOrigin: "https://example.com",
          totalEventCount: 1,
          originEventCount: 1,
          droppedEventCount: 0,
          latestOriginEvent: null,
          pausedOrigins: [],
          authorizedOrigins: [],
        },
        extra: "forbidden",
      }),
    ).toBe(false);

    expect(
      isMonitoringRuntimeResponse({
        ok: true,
        kind: "MONITORING_STATE",
        summary: {
          globalEnabled: true,
          status: "active",
          siteAccessMode: "active_tab_temporary",
          currentOrigin: "https://example.com",
          totalEventCount: 1,
          originEventCount: 1,
          droppedEventCount: 0,
          latestOriginEvent: null,
          pausedOrigins: [],
          authorizedOrigins: [],
          extra: "forbidden",
        },
      }),
    ).toBe(false);

    expect(
      isFieldEvent({
        eventId: "evt_00000001",
        schemaVersion: 1,
        fieldId: "f_1",
        controlKind: "input",
        fieldType: "password",
        sensitivityHint: "password",
        eventType: "focus",
        inShadowDom: false,
        timestamp: 1000,
        sequence: 1,
        tabId: 1,
        frameId: 0,
        pageOrigin: "https://example.com/secret",
      }),
    ).toBe(false);

    for (const forbiddenKey of ["html", "textContent", "cookies", "label"]) {
      expect(
        isFieldEvent({
          eventId: "evt_00000001",
          schemaVersion: 1,
          fieldId: "f_1",
          controlKind: "input",
          fieldType: "password",
          sensitivityHint: "password",
          eventType: "focus",
          inShadowDom: false,
          timestamp: 1000,
          sequence: 1,
          tabId: 1,
          frameId: 0,
          pageOrigin: "https://example.com",
          [forbiddenKey]: "leak",
        }),
      ).toBe(false);
    }

    const overMaxEvents = Array.from(
      { length: MONITORING_MAX_EVENTS + 1 },
      (_, idx) => ({
        eventId: `evt_${String(idx + 1).padStart(6, "0")}`,
        schemaVersion: 1,
        fieldId: "f_1",
        controlKind: "input",
        fieldType: "email",
        sensitivityHint: "email",
        eventType: "input",
        inShadowDom: false,
        timestamp: 1_700_000_000_000 + idx,
        sequence: idx + 1,
        tabId: 1,
        frameId: 0,
        pageOrigin: "https://example.com",
      }),
    );
    expect(
      isPersistedMonitoringState({
        schemaVersion: 1,
        globalEnabled: true,
        pausedOrigins: [],
        authorizedOrigins: [],
        retentionMs: 86_400_000,
        maxEvents: MONITORING_MAX_EVENTS,
        events: overMaxEvents,
        droppedEventCount: 0,
        recordedLimitations: [],
        maxNetworkEvents: MONITORING_MAX_NETWORK_EVENTS,
        networkEvents: [],
        droppedNetworkEventCount: 0,
      }),
    ).toBe(false);

    // Direct negative tests for isSessionMonitoringState & M1/legacy migration guards
    expect(isSessionMonitoringState({ activeTabIds: [1] })).toBe(false);
    expect(isSessionMonitoringState({ activeTabs: [] })).toBe(false);
    expect(isSessionMonitoringState({ activeTabs: [], readyTabs: [] })).toBe(
      false,
    );
    expect(
      isM1SessionMonitoringState({ activeTabs: [], readyTabs: [] }),
    ).toBe(true);
    expect(
      isLegacySessionMonitoringState({
        activeTabs: [{ tabId: 1, pageOrigin: "https://example.com" }],
      }),
    ).toBe(true);
    expect(
      isSessionMonitoringState({
        activeTabs: [
          { tabId: 1, pageOrigin: "https://example.com", extra: true },
        ],
        readyTabs: [],
        readyNetworkFrames: [],
      }),
    ).toBe(false);
    expect(
      isSessionMonitoringState({
        activeTabs: [{ tabId: 1, pageOrigin: "https://example.com/path" }],
        readyTabs: [],
        readyNetworkFrames: [],
      }),
    ).toBe(false);
    expect(
      isSessionMonitoringState({
        activeTabs: [{ tabId: -1, pageOrigin: "https://example.com" }],
        readyTabs: [],
        readyNetworkFrames: [],
      }),
    ).toBe(false);
    const overSessionLimit = Array.from({ length: 1_001 }, (_, idx) => ({
      tabId: idx + 1,
      pageOrigin: "https://example.com",
    }));
    expect(
      isSessionMonitoringState({
        activeTabs: overSessionLimit,
        readyTabs: [],
        readyNetworkFrames: [],
      }),
    ).toBe(false);

    expect(
      isNetworkFrameReadiness({
        tabId: 1,
        frameId: 0,
        pageOrigin: "https://example.com",
      }),
    ).toBe(true);
    expect(
      isNetworkFrameReadiness({
        tabId: 1,
        frameId: -1,
        pageOrigin: "https://example.com",
      }),
    ).toBe(false);
    expect(
      isNetworkFrameReadiness({
        tabId: 1,
        frameId: 0,
        pageOrigin: "https://example.com",
        extra: true,
      }),
    ).toBe(false);

    // WS3 contracts: form submit, event_queue_overflow, FIELD_MONITOR_READY, RECORD_MONITORING_LIMITATION, STOP_FIELD_MONITORING
    expect(
      isContentFieldInteraction({
        eventId: "evt_form_submit_1",
        fieldId: "f_1",
        controlKind: "form",
        fieldType: "form",
        sensitivityHint: "unknown",
        eventType: "submit",
        inShadowDom: false,
        timestamp: 1_700_000_000_000,
        sequence: 1,
        limitations: ["event_queue_overflow"],
      }),
    ).toBe(true);
    expect(
      isMonitoringRuntimeRequest({ type: "FIELD_MONITOR_READY" }),
    ).toBe(true);
    expect(
      isMonitoringRuntimeRequest({ type: "FIELD_MONITOR_READY", extra: 1 }),
    ).toBe(false);
    expect(
      isMonitoringRuntimeRequest({
        type: "RECORD_MONITORING_LIMITATION",
        limitationId: "lim_00000001",
        limitation: "event_queue_overflow",
        droppedCount: 3,
        timestamp: 1_700_000_000_000,
      }),
    ).toBe(true);
    expect(
      isMonitoringRuntimeRequest({
        type: "RECORD_MONITORING_LIMITATION",
        limitationId: "lim_1",
        limitation: "event_queue_overflow",
        droppedCount: 3,
        timestamp: 1_700_000_000_000,
      }),
    ).toBe(false);
    expect(
      isMonitoringRuntimeRequest({
        type: "RECORD_MONITORING_LIMITATION",
        limitationId: "lim_00000001",
        limitation: "event_queue_overflow",
        droppedCount: 0,
        timestamp: 1_700_000_000_000,
      }),
    ).toBe(false);
    expect(
      isMonitoringRuntimeResponse({
        ok: true,
        kind: "LIMITATION_RECORDED",
        applied: true,
        totalDroppedEventCount: 3,
      }),
    ).toBe(true);
    expect(
      isMonitoringRuntimeResponse({
        ok: true,
        kind: "MONITOR_READY_RECORDED",
      }),
    ).toBe(true);
    expect(isMonitoringRuntimeRequest({ type: "FIELD_MONITOR_STOPPED" })).toBe(
      true,
    );
    expect(
      isMonitoringRuntimeRequest({
        type: "FIELD_MONITOR_STOPPED",
        extra: true,
      }),
    ).toBe(false);
    expect(
      isMonitoringRuntimeResponse({
        ok: true,
        kind: "MONITOR_STOPPED_RECORDED",
      }),
    ).toBe(true);
    expect(
      isMonitoringRuntimeResponse({
        ok: true,
        kind: "MONITOR_STOPPED_RECORDED",
        extra: 1,
      }),
    ).toBe(false);
    expect(isExtensionToContentMessage({ type: "STOP_FIELD_MONITORING" })).toBe(
      true,
    );
    expect(
      isExtensionToContentMessage({
        type: "STOP_FIELD_MONITORING",
        extra: true,
      }),
    ).toBe(false);
    expect(
      isLegacyPersistedMonitoringState({
        schemaVersion: 1,
        globalEnabled: true,
        pausedOrigins: [],
        authorizedOrigins: [],
        retentionMs: 86_400_000,
        maxEvents: MONITORING_MAX_EVENTS,
        events: [],
      }),
    ).toBe(true);
    expect(
      isM1PersistedMonitoringState({
        schemaVersion: 1,
        globalEnabled: true,
        pausedOrigins: [],
        authorizedOrigins: [],
        retentionMs: 86_400_000,
        maxEvents: MONITORING_MAX_EVENTS,
        events: [],
        droppedEventCount: 0,
        recordedLimitations: [],
      }),
    ).toBe(true);
  });

  it("validates M2 NetworkEvent, ContentNetworkAttempt, UTF-8 byte calculation, and rejects unsafe fields", () => {
    const validAttempt = {
      eventId: "net_attempt_001",
      requestApi: "fetch",
      method: "POST",
      destinationOrigin: "https://collector.example",
      payloadType: "json_like",
      bodyByteLength: 42,
      inspectionStatus: "inspected_metadata",
      coverageFlags: ["late_injection"],
      timestamp: 1_700_000_000_000,
      sequence: 1,
    };
    expect(isContentNetworkAttempt(validAttempt)).toBe(true);

    const validNetworkEvent = {
      eventId: "net_event_0001",
      schemaVersion: 1,
      requestApi: "fetch",
      method: "POST",
      destinationOrigin: "https://collector.example",
      isThirdParty: true,
      payloadType: "json_like",
      bodyByteLength: 42,
      inspectionStatus: "inspected_metadata",
      trustProvenance: "main_world_untrusted_page_telemetry",
      coverageFlags: ["late_injection"],
      timestamp: 1_700_000_000_000,
      sequence: 1,
      tabId: 1,
      frameId: 0,
      pageOrigin: "https://example.com",
    };
    expect(isNetworkEvent(validNetworkEvent)).toBe(true);
    for (const [check, fixture] of [[isContentNetworkAttempt, validAttempt], [isNetworkEvent, validNetworkEvent]] as const) {
      const unreadable = { ...fixture, inspectionStatus: "uninspected_stream" };
      const evidence = { category: "email", timing: "before", action: "observed" };
      expect(check({ ...fixture, evidence })).toBe(true);
      expect(check({ ...unreadable, evidence })).toBe(false);
      expect(check({ ...unreadable, evidence: { ...evidence, action: "unverified" } })).toBe(false);
      expect(check({ ...fixture, destinationOrigin: null, evidence })).toBe(false);
      expect(check({ ...unreadable, evidence: { category: "none", timing: "unknown", action: "unverified" } })).toBe(true);
    }

    // Rejects raw bodies, payload values, JSON keys, FormData keys, URLSearchParams keys, headers
    for (const forbiddenKey of [
      "body",
      "rawBody",
      "payload",
      "value",
      "jsonKeys",
      "keys",
      "formKeys",
      "fieldNames",
      "urlSearchParamsKeys",
      "searchParams",
      "headers",
      "rawUrl",
      "path",
      "query",
      "fragment",
      "credentials",
    ]) {
      expect(
        isNetworkEvent({ ...validNetworkEvent, [forbiddenKey]: "sensitive" }),
      ).toBe(false);
      expect(
        isContentNetworkAttempt({ ...validAttempt, [forbiddenKey]: "sensitive" }),
      ).toBe(false);
    }

    // Rejects URL paths, query strings, fragments, and credentials in destinationOrigin
    for (const badDest of [
      "https://collector.example/api/leak",
      "https://collector.example?secret=123",
      "https://collector.example#token=abc",
      "https://user:pass@collector.example",
      "data:text/plain,leak",
      "javascript:alert(1)",
    ]) {
      expect(
        isNetworkEvent({ ...validNetworkEvent, destinationOrigin: badDest }),
      ).toBe(false);
      expect(
        isContentNetworkAttempt({ ...validAttempt, destinationOrigin: badDest }),
      ).toBe(false);
    }

    // Allows destinationOrigin: null with unknown third-party attribution when destination fails safely
    expect(
      isNetworkEvent({
        ...validNetworkEvent,
        destinationOrigin: null,
        isThirdParty: "unknown",
        inspectionStatus: "uninspected_error",
        coverageFlags: ["destination_unverified"],
      }),
    ).toBe(true);

    // Rejects duplicate coverageFlags and invalid trustProvenance
    expect(
      isNetworkEvent({
        ...validNetworkEvent,
        coverageFlags: ["late_injection", "late_injection"],
      }),
    ).toBe(false);
    expect(
      isNetworkEvent({
        ...validNetworkEvent,
        trustProvenance: "browser_verified",
      }),
    ).toBe(false);

    // Multi-byte UTF-8 size calculation (> string .length) and MAX_NETWORK_EVENT_BYTES enforcement
    const twoByteText = "é".repeat(10); // 10 UTF-16 code units, 20 UTF-8 bytes
    expect(twoByteText).toHaveLength(10);
    expect(getUtf8ByteLength(twoByteText)).toBe(20);
    expect(getSerializedUtf8Bytes({ text: twoByteText })).toBeGreaterThan(25);

    const oversizedOrigin = `https://${"a".repeat(500)}.example`;
    const nearLimitEvent = {
      ...validNetworkEvent,
      destinationOrigin: oversizedOrigin,
      coverageFlags: [
        "late_injection",
        "wrapper_tampered",
        "early_buffer_overflow",
        "bridge_handshake_timeout",
        "destination_unverified",
        "missing_frame_id",
      ],
      eventId: "e".repeat(64),
    };
    const bytes = getSerializedUtf8Bytes(nearLimitEvent);
    if (bytes <= MAX_NETWORK_EVENT_BYTES) {
      expect(isNetworkEvent(nearLimitEvent)).toBe(true);
    } else {
      expect(isNetworkEvent(nearLimitEvent)).toBe(false);
    }

    // Partial M1/M2 recovery preserves valid M1 state and strips unsafe network entries
    const partial = recoverPartialPersistedMonitoringState({
      schemaVersion: 1,
      globalEnabled: true,
      pausedOrigins: ["https://paused.example"],
      authorizedOrigins: ["https://auth.example"],
      retentionMs: 86_400_000,
      maxEvents: MONITORING_MAX_EVENTS,
      events: [],
      droppedEventCount: 2,
      networkEvents: [validNetworkEvent, { ...validNetworkEvent, body: "leak" }],
    });
    expect(partial).not.toBeNull();
    expect(partial?.maxNetworkEvents).toBe(MONITORING_MAX_NETWORK_EVENTS);
    expect(partial?.networkEvents).toHaveLength(1);
    expect(partial?.droppedNetworkEventCount).toBe(1);
    expect(partial?.pausedOrigins).toEqual(["https://paused.example"]);

    expect(
      recoverPartialPersistedMonitoringState({
        schemaVersion: 1,
        globalEnabled: true,
        pausedOrigins: [],
        authorizedOrigins: [],
        retentionMs: 86_400_000,
        maxEvents: MONITORING_MAX_EVENTS,
        events: [],
        unknownKey: true,
      }),
    ).toBeNull();
  });
});

it("only accepts supported read metadata without values", () => {
  const read = makeInteraction({ eventType: "script_read" });
  expect(isContentFieldInteraction(read)).toBe(true);
  expect(isContentFieldInteraction({ ...read, fieldType: "password" })).toBe(false);
  expect(isContentFieldInteraction({ ...read, value: "synthetic" })).toBe(false);
});
