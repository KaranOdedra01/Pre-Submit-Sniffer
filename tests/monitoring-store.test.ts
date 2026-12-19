import { afterEach, describe, expect, it, vi } from "vitest";
import { normalizeContentInteractionsFromSender } from "../extension/src/shared/field-event-normalizer.js";
import {
  LIMITATION_RETRY_TTL_MS,
  MAX_RECORDED_LIMITATIONS,
  MONITORING_DEFAULT_RETENTION_MS,
  MONITORING_MAX_EVENTS,
  MONITORING_MAX_FUTURE_SKEW_MS,
  type FieldEvent,
} from "../extension/src/shared/types.js";
import {
  ChromeStorageMonitoringStore,
  MONITORING_STORAGE_KEY,
  getChromeLocalStorageAdapter,
  type StorageAreaAdapter,
} from "../extension/src/storage/monitoring-store.js";

function createMemoryStorage(
  initial: Record<string, unknown> = {},
): StorageAreaAdapter & { rawData: Map<string, unknown> } {
  const data = new Map<string, unknown>(Object.entries(initial));
  return {
    rawData: data,
    get: (key: string) => Promise.resolve({ [key]: data.get(key) }),
    set: (items: Record<string, unknown>) => {
      for (const [k, v] of Object.entries(items)) {
        data.set(k, v);
      }
      return Promise.resolve();
    },
  };
}

function makeFieldEvent(
  index: number,
  overrides: Partial<FieldEvent> = {},
): FieldEvent {
  return {
    eventId: `evt_${String(index).padStart(6, "0")}`,
    schemaVersion: 1,
    fieldId: "f_1",
    controlKind: "input",
    fieldType: "email",
    sensitivityHint: "email",
    eventType: "input",
    inShadowDom: false,
    timestamp: 1_700_000_000_000 + index,
    sequence: index,
    tabId: 1,
    frameId: 0,
    pageOrigin: "https://example.com",
    ...overrides,
  };
}

describe("WS1 ChromeStorageMonitoringStore", () => {
  it("initializes default state and recovers cleanly from corrupted storage", async () => {
    const emptyStore = new ChromeStorageMonitoringStore(createMemoryStorage());
    const initial = await emptyStore.getState(1_700_000_000_000);

    expect(initial).toEqual({
      schemaVersion: 1,
      globalEnabled: true,
      pausedOrigins: [],
      authorizedOrigins: [],
      retentionMs: MONITORING_DEFAULT_RETENTION_MS,
      maxEvents: MONITORING_MAX_EVENTS,
      events: [],
      droppedEventCount: 0,
      recordedLimitations: [],
    });

    const corruptStorage = createMemoryStorage({
      [MONITORING_STORAGE_KEY]: { broken: true, events: [{ rawValue: "leak" }] },
    });
    const recoveredStore = new ChromeStorageMonitoringStore(corruptStorage);
    const recovered = await recoveredStore.getState(1_700_000_000_000);
    expect(recovered.events).toEqual([]);
    expect(recovered.maxEvents).toBe(500);

    const persistedAfterRecovery = corruptStorage.rawData.get(
      MONITORING_STORAGE_KEY,
    );
    expect(persistedAfterRecovery).toEqual(recovered);
    expect(JSON.stringify(persistedAfterRecovery)).not.toContain("rawValue");
    expect(JSON.stringify(persistedAfterRecovery)).not.toContain("broken");
  });

  it("enforces the 500-event FIFO limit when appending beyond capacity", async () => {
    const store = new ChromeStorageMonitoringStore(createMemoryStorage());
    const now = 1_700_000_001_000;
    const batch = Array.from({ length: 520 }, (_, i) =>
      makeFieldEvent(i + 1, { timestamp: now - 1000 + i }),
    );

    const result = await store.appendEvents(batch, now);
    expect(result.recordedCount).toBe(520);
    expect(result.state.events).toHaveLength(500);
    expect(result.state.events[0]?.eventId).toBe("evt_000021");
    expect(result.state.events[499]?.eventId).toBe("evt_000520");
  });

  it("enforces 24-hour retention pruning on read and append", async () => {
    const store = new ChromeStorageMonitoringStore(createMemoryStorage());
    const now = 2_000_000_000_000;
    const expired = makeFieldEvent(1, {
      timestamp: now - MONITORING_DEFAULT_RETENTION_MS - 1,
    });
    const exactBoundary = makeFieldEvent(2, {
      timestamp: now - MONITORING_DEFAULT_RETENTION_MS,
    });
    const recent = makeFieldEvent(3, { timestamp: now - 1000 });

    const appended = await store.appendEvents(
      [expired, exactBoundary, recent],
      now,
    );
    expect(appended.recordedCount).toBe(2);
    expect(appended.state.events.map((e) => e.eventId)).toEqual([
      "evt_000002",
      "evt_000003",
    ]);

    const later = await store.getState(now + 10);
    expect(later.events.map((e) => e.eventId)).toEqual(["evt_000003"]);
  });

  it("deduplicates events by eventId within a batch and across appends", async () => {
    const store = new ChromeStorageMonitoringStore(createMemoryStorage());
    const now = 1_700_000_000_000;
    const first = makeFieldEvent(1, { timestamp: now });
    const second = makeFieldEvent(2, { timestamp: now + 1 });

    const r1 = await store.appendEvents([first, first, second], now + 10);
    expect(r1.recordedCount).toBe(2);
    expect(r1.deduplicatedCount).toBe(1);

    const r2 = await store.appendEvents([second], now + 20);
    expect(r2.recordedCount).toBe(0);
    expect(r2.deduplicatedCount).toBe(1);
    expect(r2.state.events).toHaveLength(2);
  });

  it("supports clearing all history or a single origin while preserving settings", async () => {
    const store = new ChromeStorageMonitoringStore(createMemoryStorage());
    const now = 1_700_000_000_000;

    await store.setGlobalEnabled(false, now);
    await store.syncAuthorizedOrigins(
      ["https://a.example", "https://b.example", "https://a.example"],
      now,
    );
    await store.setOriginPaused("https://b.example", true, now);
    await store.appendEvents(
      [
        makeFieldEvent(1, { pageOrigin: "https://a.example", timestamp: now }),
        makeFieldEvent(2, { pageOrigin: "https://b.example", timestamp: now }),
      ],
      now,
    );

    const originCleared = await store.clearOriginHistory("https://a.example", now);
    expect(originCleared.removedCount).toBe(1);
    expect(originCleared.state.events.map((e) => e.pageOrigin)).toEqual([
      "https://b.example",
    ]);

    const allCleared = await store.clearAllHistory(now);
    expect(allCleared.removedCount).toBe(1);
    expect(allCleared.state.events).toEqual([]);
    expect(allCleared.state.globalEnabled).toBe(false);
    expect(allCleared.state.authorizedOrigins).toEqual([
      "https://a.example",
      "https://b.example",
    ]);
    expect(allCleared.state.pausedOrigins).toEqual(["https://b.example"]);
  });

  it("rejects invalid events and unredacted origins without modifying storage", async () => {
    const store = new ChromeStorageMonitoringStore(createMemoryStorage());
    const now = 1_700_000_000_000;

    const dirtyEvent = {
      ...makeFieldEvent(1, { timestamp: now }),
      value: "raw-password",
    } as unknown as FieldEvent;

    await expect(store.appendEvents([dirtyEvent], now)).rejects.toThrow(
      "Attempted to persist an invalid FieldEvent.",
    );
    const sensitiveUrl =
      "https://user:SuperSecret@example.com/reset-password?token=SecretToken123#fragSecret";

    const captureError = async (fn: () => Promise<unknown>): Promise<string> => {
      try {
        await fn();
      } catch (err: unknown) {
        return err instanceof Error ? err.message : "";
      }
      throw new Error("Expected rejection");
    };

    for (const msg of [
      await captureError(() => store.clearOriginHistory(sensitiveUrl, now)),
      await captureError(() => store.setOriginPaused(sensitiveUrl, true, now)),
      await captureError(() =>
        store.syncAuthorizedOrigins([sensitiveUrl], now),
      ),
    ]) {
      expect(msg).toBe("Invalid normalized pageOrigin.");
      expect(msg).not.toContain("SuperSecret");
      expect(msg).not.toContain("reset-password");
      expect(msg).not.toContain("SecretToken123");
      expect(msg).not.toContain("fragSecret");
    }

    await expect(
      store.appendEvents(
        [
          makeFieldEvent(2, {
            timestamp: now + MONITORING_MAX_FUTURE_SKEW_MS + 1,
          }),
        ],
        now,
      ),
    ).rejects.toThrow("invalid future timestamp");

    const state = await store.getState(now);
    expect(state.events).toEqual([]);
  });

  it("propagates storage write failures without reporting success and keeps queue healthy", async () => {
    const backing = createMemoryStorage();
    let shouldFailWrite = true;
    const flakyStorage: StorageAreaAdapter = {
      get: (key: string) => backing.get(key),
      set: (items: Record<string, unknown>) => {
        if (shouldFailWrite) {
          return Promise.reject(new Error("Quota exceeded"));
        }
        return backing.set(items);
      },
    };

    const store = new ChromeStorageMonitoringStore(flakyStorage);
    const now = 1_700_000_000_000;

    await expect(
      store.appendEvents([makeFieldEvent(1, { timestamp: now })], now),
    ).rejects.toThrow("Quota exceeded");
    await expect(store.clearAllHistory(now)).rejects.toThrow("Quota exceeded");

    shouldFailWrite = false;
    const recoveredAppend = await store.appendEvents(
      [makeFieldEvent(2, { timestamp: now + 1 })],
      now + 1,
    );
    expect(recoveredAppend.recordedCount).toBe(1);
    expect(recoveredAppend.state.events.map((e) => e.eventId)).toEqual([
      "evt_000002",
    ]);
  });

  it("proves end-to-end privacy from sender normalization to persisted storage JSON", async () => {
    const storage = createMemoryStorage();
    const store = new ChromeStorageMonitoringStore(storage);
    const now = 1_700_000_000_000;

    const batch = {
      type: "RECORD_FIELD_INTERACTIONS",
      interactions: [
        {
          eventId: "evt_e2e_0001",
          fieldId: "f_1",
          controlKind: "input",
          fieldType: "password",
          sensitivityHint: "password",
          eventType: "input",
          inShadowDom: false,
          timestamp: now,
          sequence: 1,
        },
      ],
    };

    const sender = {
      id: "ext-id",
      frameId: 0,
      origin: "https://shop.example:8443",
      url: "https://user:SuperSecretPass@shop.example:8443/reset-password?email=alice@example.com&token=secretToken#access_token=abc",
      tab: {
        id: 42,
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
        url: "https://user:SuperSecretPass@shop.example:8443/reset-password?email=alice@example.com&token=secretToken#access_token=abc",
      } as chrome.tabs.Tab,
    };

    const normalized = normalizeContentInteractionsFromSender(batch, sender, now);
    expect(normalized.ok).toBe(true);
    if (!normalized.ok) {
      throw new Error("Expected normalization to succeed");
    }

    await store.appendEvents(normalized.events, now);
    const serialized = JSON.stringify(storage.rawData.get(MONITORING_STORAGE_KEY));

    expect(serialized).toContain("https://shop.example:8443");
    for (const secretFragment of [
      "SuperSecretPass",
      "reset-password",
      "alice@example.com",
      "secretToken",
      "access_token",
      "user:",
    ]) {
      expect(serialized).not.toContain(secretFragment);
    }
  });

  describe("getChromeLocalStorageAdapter", () => {
    afterEach(() => {
      delete (globalThis as { chrome?: unknown }).chrome;
    });

    it("returns undefined when chrome.storage is unavailable and delegates get/set when mocked", async () => {
      expect(getChromeLocalStorageAdapter()).toBeUndefined();

      const get = vi.fn(() => Promise.resolve({ [MONITORING_STORAGE_KEY]: {} }));
      const set = vi.fn(() => Promise.resolve());
      (globalThis as { chrome?: unknown }).chrome = {
        storage: {
          local: { get, set },
        },
      };

      const adapter = getChromeLocalStorageAdapter();
      expect(adapter).toBeDefined();
      await adapter?.get(MONITORING_STORAGE_KEY);
      await adapter?.set({ [MONITORING_STORAGE_KEY]: { ok: true } });

      expect(get).toHaveBeenCalledWith(MONITORING_STORAGE_KEY);
      expect(set).toHaveBeenCalledWith({
        [MONITORING_STORAGE_KEY]: { ok: true },
      });
    });
  });

  it("serializes concurrent writes so no events are lost", async () => {
    const store = new ChromeStorageMonitoringStore(createMemoryStorage());
    const now = 1_700_000_000_000;

    await Promise.all([
      store.appendEvents([makeFieldEvent(1, { timestamp: now })], now),
      store.appendEvents([makeFieldEvent(2, { timestamp: now + 1 })], now + 1),
      store.appendEvents([makeFieldEvent(3, { timestamp: now + 2 })], now + 2),
    ]);

    const finalState = await store.getState(now + 10);
    expect(finalState.events.map((e) => e.eventId)).toEqual([
      "evt_000001",
      "evt_000002",
      "evt_000003",
    ]);
  });

  it("migrates legacy WS1 persisted state cleanly without dropping events", async () => {
    const now = 1_700_000_000_000;
    const legacyStorage = createMemoryStorage({
      [MONITORING_STORAGE_KEY]: {
        schemaVersion: 1,
        globalEnabled: false,
        pausedOrigins: ["https://paused.example"],
        authorizedOrigins: ["https://auth.example"],
        retentionMs: MONITORING_DEFAULT_RETENTION_MS,
        maxEvents: MONITORING_MAX_EVENTS,
        events: [makeFieldEvent(1, { timestamp: now - 1_000 })],
      },
    });
    const store = new ChromeStorageMonitoringStore(legacyStorage);
    const migrated = await store.getState(now);

    expect(migrated.globalEnabled).toBe(false);
    expect(migrated.pausedOrigins).toEqual(["https://paused.example"]);
    expect(migrated.authorizedOrigins).toEqual(["https://auth.example"]);
    expect(migrated.events).toHaveLength(1);
    expect(migrated.droppedEventCount).toBe(0);
    expect(migrated.recordedLimitations).toEqual([]);
    expect(legacyStorage.rawData.get(MONITORING_STORAGE_KEY)).toEqual(migrated);
  });

  it("deduplicates limitations across storms, honors old-timestamp retries via SW timestamps, enforces capacity fail-safe, and preserves IDs on clearAllHistory", async () => {
    const store = new ChromeStorageMonitoringStore(createMemoryStorage());
    const t0 = 1_700_000_000_000;

    // Lost-ACK scenario: first recorded at t0 with a valid client timestamp
    const first = await store.recordLimitation(
      {
        limitationId: "lim_orig_1",
        droppedCount: 5,
        clientTimestamp: t0 - (LIMITATION_RETRY_TTL_MS - 1_000),
      },
      t0,
    );
    expect(first).toMatchObject({
      ok: true,
      applied: true,
      totalDroppedEventCount: 5,
    });

    // Storm: 499 more unique limitation IDs fill capacity to MAX_RECORDED_LIMITATIONS (500)
    for (let i = 1; i < MAX_RECORDED_LIMITATIONS; i++) {
      const res = await store.recordLimitation(
        {
          limitationId: `lim_storm_${String(i)}`,
          droppedCount: 1,
          clientTimestamp: t0 + i,
        },
        t0 + i,
      );
      expect(res.ok).toBe(true);
    }

    // Old-timestamp duplicate retry of lim_orig_1 (original clientTimestamp is now >5m old relative to t0 + 10_000,
    // while server recording timestamp t0 is well within the 5-minute TTL)
    const dupRetry = await store.recordLimitation(
      {
        limitationId: "lim_orig_1",
        droppedCount: 5,
        clientTimestamp: t0 - (LIMITATION_RETRY_TTL_MS - 1_000),
      },
      t0 + 10_000,
    );
    expect(dupRetry).toMatchObject({
      ok: true,
      applied: false,
      totalDroppedEventCount: 5 + (MAX_RECORDED_LIMITATIONS - 1),
    });

    // New unseen ID with the same stale clientTimestamp MUST still be rejected
    const unseenStale = await store.recordLimitation(
      {
        limitationId: "lim_new_stale",
        droppedCount: 1,
        clientTimestamp: t0 - (LIMITATION_RETRY_TTL_MS - 1_000),
      },
      t0 + 10_000,
    );
    expect(unseenStale.ok).toBe(false);

    // Duplicate retry with invalid future skew MUST still be rejected
    const dupFuture = await store.recordLimitation(
      {
        limitationId: "lim_orig_1",
        droppedCount: 5,
        clientTimestamp: t0 + 10_000 + MONITORING_MAX_FUTURE_SKEW_MS + 100,
      },
      t0 + 10_000,
    );
    expect(dupFuture.ok).toBe(false);

    // Capacity fail-safe: a 501st unseen valid ID is rejected without evicting unexpired entries
    const overflowCap = await store.recordLimitation(
      {
        limitationId: "lim_0501",
        droppedCount: 2,
        clientTimestamp: t0 + 10_000,
      },
      t0 + 10_000,
    );
    expect(overflowCap).toEqual({
      ok: false,
      errorCode: "INTERNAL_ERROR",
      message: "Limitation deduplication capacity reached.",
    });

    // clearAllHistory resets events and droppedEventCount but preserves unexpired recordedLimitations
    await store.appendEvents(
      [makeFieldEvent(1, { timestamp: t0 + 10_000 })],
      t0 + 10_000,
    );
    await store.clearAllHistory(t0 + 10_001);
    const afterClear = await store.getState(t0 + 10_002);
    expect(afterClear.events).toEqual([]);
    expect(afterClear.droppedEventCount).toBe(0);
    expect(afterClear.recordedLimitations).toHaveLength(MAX_RECORDED_LIMITATIONS);

    // Retrying lim_orig_1 after clearAllHistory still deduplicates safely without double-counting
    const retryAfterClear = await store.recordLimitation(
      {
        limitationId: "lim_orig_1",
        droppedCount: 5,
        clientTimestamp: t0 - (LIMITATION_RETRY_TTL_MS - 1_000),
      },
      t0 + 10_003,
    );
    expect(retryAfterClear).toMatchObject({
      ok: true,
      applied: false,
      totalDroppedEventCount: 0,
    });
  });

  it("preserves unexpired limitation IDs across small backward clock adjustments", async () => {
    const store = new ChromeStorageMonitoringStore(createMemoryStorage());
    const t0 = 1_700_000_000_000;

    const first = await store.recordLimitation(
      {
        limitationId: "lim_clock_1",
        droppedCount: 4,
        clientTimestamp: t0,
      },
      t0,
    );
    expect(first).toMatchObject({
      ok: true,
      applied: true,
      totalDroppedEventCount: 4,
    });

    // Simulate a 10-second backward clock adjustment on subsequent retry
    const retryAfterBackwardClock = await store.recordLimitation(
      {
        limitationId: "lim_clock_1",
        droppedCount: 4,
        clientTimestamp: t0,
      },
      t0 - 10_000,
    );
    expect(retryAfterBackwardClock).toMatchObject({
      ok: true,
      applied: false,
      totalDroppedEventCount: 4,
    });
  });
});
