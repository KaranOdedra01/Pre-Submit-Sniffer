import { describe, expect, it } from "vitest";
import { normalizeContentInteractionsFromSender } from "../extension/src/shared/field-event-normalizer.js";
import {
  MONITORING_BATCH_MAX_SIZE,
  MONITORING_MAX_EVENTS,
  MONITORING_MAX_FUTURE_SKEW_MS,
} from "../extension/src/shared/types.js";
import {
  isContentFieldBatchMessage,
  isContentFieldInteraction,
  isExtensionToContentMessage,
  isFieldEvent,
  isLegacyPersistedMonitoringState,
  isLegacySessionMonitoringState,
  isMonitoringRuntimeRequest,
  isMonitoringRuntimeResponse,
  isPersistedMonitoringState,
  isSessionMonitoringState,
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
      }),
    ).toBe(false);

    // Direct negative tests for isSessionMonitoringState & legacy migration guards
    expect(isSessionMonitoringState({ activeTabIds: [1] })).toBe(false);
    expect(isSessionMonitoringState({ activeTabs: [] })).toBe(false);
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
      }),
    ).toBe(false);
    expect(
      isSessionMonitoringState({
        activeTabs: [{ tabId: 1, pageOrigin: "https://example.com/path" }],
        readyTabs: [],
      }),
    ).toBe(false);
    expect(
      isSessionMonitoringState({
        activeTabs: [{ tabId: -1, pageOrigin: "https://example.com" }],
        readyTabs: [],
      }),
    ).toBe(false);
    const overSessionLimit = Array.from({ length: 1_001 }, (_, idx) => ({
      tabId: idx + 1,
      pageOrigin: "https://example.com",
    }));
    expect(
      isSessionMonitoringState({ activeTabs: overSessionLimit, readyTabs: [] }),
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
  });
});
