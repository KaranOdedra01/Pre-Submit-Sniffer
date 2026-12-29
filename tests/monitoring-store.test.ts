import { summarizeReport } from "../extension/src/export-data";
import { reduceRequest, RequestCorrelation } from "../extension/src/background/observation";
import { isContentNetworkAttempt, isNetworkEvent, isPersistedMonitoringState } from "../extension/src/shared/validation";
import { summarizeWeek } from "../extension/src/week";
import { afterEach, describe, expect, it, vi } from "vitest";
import { normalizeContentInteractionsFromSender } from "../extension/src/shared/field-event-normalizer.js";
import {
  LIMITATION_RETRY_TTL_MS,
  MAX_NETWORK_EVENT_BYTES,
  MAX_PERSISTED_STATE_BYTES,
  MAX_RECORDED_LIMITATIONS,
  MONITORING_DEFAULT_RETENTION_MS,
  MONITORING_MAX_EVENTS,
  MONITORING_MAX_FUTURE_SKEW_MS,
  MONITORING_MAX_NETWORK_EVENTS,
  type FieldEvent,
  type NetworkEvent,
} from "../extension/src/shared/types.js";
import { getSerializedUtf8Bytes } from "../extension/src/shared/validation.js";
import {
  ChromeStorageMonitoringStore,
  CONSENT_KEY,
  MONITORING_STORAGE_KEY,
  getChromeSessionHistoryAdapter,
  preparePrivateSession,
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

function makeNetworkEvent(
  index: number,
  overrides: Partial<NetworkEvent> = {},
): NetworkEvent {
  return {
    eventId: `net_${String(index).padStart(6, "0")}`,
    schemaVersion: 1,
    requestApi: "fetch",
    method: "POST",
    destinationOrigin: "https://collector.example",
    isThirdParty: true,
    payloadType: "json_like",
    bodyByteLength: 64,
    inspectionStatus: "inspected_metadata",
    trustProvenance: "main_world_untrusted_page_telemetry",
    timestamp: 1_700_000_000_000 + index,
    sequence: index,
    tabId: 1,
    frameId: 0,
    pageOrigin: "https://example.com",
    ...overrides,
  };
}

describe("storage work under load", () => {
  it("keeps destination and page validation separate within each snapshot", async () => {
    const store = new ChromeStorageMonitoringStore(createMemoryStorage());
    const state = await store.getState();
    const socket = "wss://collector.example";
    const first = makeNetworkEvent(1, { destinationOrigin: socket });
    expect(isPersistedMonitoringState({ ...state, networkEvents: [first] })).toBe(true);
    expect(isPersistedMonitoringState({ ...state, networkEvents: [
      first, makeNetworkEvent(2, { pageOrigin: socket }),
    ] })).toBe(false);
    expect(isPersistedMonitoringState({ ...state, capacityEvictions: -1 })).toBe(false);
    expect(isPersistedMonitoringState({ ...state, legacyNetworkLoss: 1.5 })).toBe(false);
  });

  it("separates both FIFO limits from legacy totals, capture failures and expiry", async () => {
    const local = createMemoryStorage();
    const store = new ChromeStorageMonitoringStore(local);
    const now = 1_700_000_001_000;
    const initial = await store.getState(now);
    local.rawData.set(MONITORING_STORAGE_KEY, { ...initial, capacityEvictions: undefined,
      legacyNetworkLoss: undefined, droppedNetworkEventCount: 7 });
    await store.appendEvents(Array.from({length: 501}, (_, i) => makeFieldEvent(i + 1)), now);
    const { state } = await store.appendNetworkEvents(
      Array.from({length: 501}, (_, i) => makeNetworkEvent(i + 1)), now);
    expect(state.events).toHaveLength(500);
    expect(state.networkEvents).toHaveLength(500);
    expect(state).toMatchObject({ capacityEvictions: 2, legacyNetworkLoss: 7,
      droppedEventCount: 0, droppedNetworkEventCount: 0 });
    const restarted = new ChromeStorageMonitoringStore(local);
    expect(await restarted.getState(now + state.retentionMs + 1)).toMatchObject({
      events: [], networkEvents: [], capacityEvictions: 2, legacyNetworkLoss: 7 });
    expect((await restarted.clearAllHistory(now + state.retentionMs + 2)).state)
      .toMatchObject({ capacityEvictions: 0, legacyNetworkLoss: 0 });
  });

  it("skips duplicate and unchanged writes without skipping retention", async () => {
    const local = createMemoryStorage();
    const store = new ChromeStorageMonitoringStore(local);
    const now = 1_700_000_000_005;
    const field = makeFieldEvent(1);
    const network = makeNetworkEvent(2);
    await store.appendEvents([field], now);
    await store.appendNetworkEvents([network], now);
    const writes = vi.spyOn(local, "set");
    expect((await store.appendEvents([field], now)).deduplicatedCount).toBe(1);
    expect((await store.appendNetworkEvents([network], now)).deduplicatedCount).toBe(1);
    await store.syncAuthorizedOrigins([], now);
    expect(writes).not.toHaveBeenCalled();
    const expired = await store.syncAuthorizedOrigins([], now + MONITORING_DEFAULT_RETENTION_MS);
    expect(expired.events).toHaveLength(0);
    expect(expired.networkEvents).toHaveLength(0);
    expect(writes).toHaveBeenCalledTimes(1);
  });

  it("drops failed consent lookups and separates readers across a pause", async () => {
    const local = createMemoryStorage();
    const store = new ChromeStorageMonitoringStore(local);
    vi.spyOn(local, "get").mockRejectedValueOnce(new Error("read failed"));
    const failed = store.getConsent(1);
    expect(store.getConsent(1)).toBe(failed);
    await expect(failed).rejects.toThrow("read failed");
    const first = store.getConsent(2);
    const pause = store.setGlobalEnabled(false, 3);
    const next = store.getConsent(4);
    expect((await first).globalEnabled).toBe(true);
    await pause;
    expect((await next).globalEnabled).toBe(false);
  });
});

describe("queued activity across deletion", () => {
  it.each(["all", "origin"])("rejects delayed batches after %s clear and worker restart", async scope => {
    const local = createMemoryStorage();
    const storage = { ...local, session: createMemoryStorage() };
    const first = new ChromeStorageMonitoringStore(storage);
    const now = 1_700_000_000_100;
    const late = makeFieldEvent(1);
    const other = makeFieldEvent(2, {pageOrigin: "https://other.example"});
    if (scope === "all") await first.clearAllHistory(now);
    else await first.clearOriginHistory(late.pageOrigin, now);
    const restarted = new ChromeStorageMonitoringStore(storage);
    const fresh = makeFieldEvent(3, { timestamp: now + 1 });
    const result = await restarted.appendEvents([late, other, fresh], now + 2);
    expect(result.state.events).toEqual(scope === "all" ? [fresh] : [other, fresh]);
    const network = await restarted.appendNetworkEvents([
      makeNetworkEvent(1), makeNetworkEvent(2, {timestamp: now + 1}),
    ], now + 3);
    expect(network.state.networkEvents.map(e => e.sequence)).toEqual([2]);
    expect(local.rawData.has("pss_clear_cutoffs")).toBe(false);
  });
});

describe("optional browser metadata", () => {
  afterEach(() => { vi.useRealTimers(); });
  const evidence = { category: "email", action: "observed", timing: "before" } as const;
  const request = {
    tabId: 1, frameId: 0, documentId: "document", documentLifecycle: "active",
    type: "xmlhttprequest", method: "POST", initiator: "https://example.com",
    url: "https://collector.example/private?synthetic=secret",
  } as const;
  it("coalesces only simultaneous same-document lookups and invalidates stale work", async () => {
    vi.useFakeTimers();
    const notify = vi.fn();
    const pending = new RequestCorrelation(notify);
    const scope = reduceRequest(request);
    if (!scope) throw Error("Missing fixture");
    const ready = vi.fn(() => Promise.resolve(true));
    const burst = Array.from({ length: 100 }, () => pending.browser(scope, ready));
    burst.push(pending.browser({ ...scope, documentId: "replacement" }, ready));
    expect(ready).toHaveBeenCalledTimes(2);
    await Promise.all(burst);
    expect(await pending.browser(scope, ready)).toBe(true);
    expect(ready).toHaveBeenCalledTimes(3);
    const stale = pending.browser(scope, ready);
    pending.clear();
    expect(await stale).toBe(false);
    const overflow = Array.from({ length: 1000 }, () => pending.browser(scope, ready));
    expect((await Promise.all(overflow)).some(Boolean)).toBe(false);
    expect(ready).toHaveBeenCalledTimes(5);
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(1501);
    const fresh = reduceRequest(request);
    if (!fresh) throw Error("Missing fixture");
    expect(await pending.browser(fresh, ready)).toBe(true);
    pending.page(makeNetworkEvent(1, { evidence }), fresh.documentId, Date.now());
    vi.advanceTimersByTime(751);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("drops unscoped requests and strips paths and queries immediately", () => {
    for (const override of [{ tabId: -1 }, { documentId: "" }, { documentLifecycle: "cached" },
      { initiator: "null" }, { method: "OPTIONS" }, { type: "websocket" as const }])
      expect(reduceRequest({ ...request, ...override })).toBeUndefined();
    expect(JSON.stringify(reduceRequest(request))).not.toMatch(/private|secret/);
  });
  it("requires one pair across both arrival orders and rejects competing or stale evidence", () => {
    vi.useFakeTimers();
    const notify = vi.fn();
    const pending = new RequestCorrelation(notify);
    const attempt = makeNetworkEvent(1, { evidence });
    function scope() {
      const value = reduceRequest(request);
      if (!value) throw Error("Expected supported request");
      return value;
    }
    const page = () => { pending.page(attempt, "document", Date.now()); };
    const browser = () => { pending.add(scope()); };
    for (const actions of [[page, browser], [browser, page], [page, page, browser],
      [browser, page, browser], [browser], [page], [browser, page, () => { pending.clear(); }]]) {
      actions.forEach(fn => { fn(); });
      vi.advanceTimersByTime(800);
    }
    for (const override of [{ tabId: 2 }, { frameId: 1 }, { documentId: "old" },
      { pageOrigin: "https://other.invalid" }, { method: "GET" },
      { destinationOrigin: "https://other.invalid" }, { resource: "ping" as const },
      { timestamp: Date.now() - 900 }]) {
      page();
      pending.add({ ...scope(), ...override });
      vi.advanceTimersByTime(800);
    }
    expect(notify).toHaveBeenCalledTimes(2);
  });
  it("uses receipt time on slow writes and discards failed, ambiguous or invalidated pairs", async () => {
    vi.useFakeTimers();
    for (const outcome of ["saved", "failed", "revoked", "ambiguous"]) {
      const notify = vi.fn();
      const pending = new RequestCorrelation(notify);
      const scope = reduceRequest(request);
      if (!scope) throw Error("missing request");
      let finish!: (saved: boolean) => void;
      const retained = new Promise<boolean>(resolve => { finish = resolve; });
      pending.add(scope);
      pending.page(makeNetworkEvent(1, { evidence }), scope.documentId, Date.now(), retained);
      if (outcome === "ambiguous")
        pending.page(makeNetworkEvent(2), scope.documentId, Date.now());
      vi.advanceTimersByTime(1500);
      expect(notify).not.toHaveBeenCalled();
      if (outcome === "revoked") pending.clear();
      finish(outcome !== "failed");
      await Promise.resolve();
      expect(notify).toHaveBeenCalledTimes(outcome === "saved" ? 1 : 0);
    }
  });
  it("rejects page-supplied browser evidence and incompatible persisted evidence", () => {
    const attempt = { evidence, eventId: "net_000001", requestApi: "fetch", method: "POST",
      destinationOrigin: "https://collector.example", payloadType: "text", bodyByteLength: 5,
      inspectionStatus: "inspected_metadata", timestamp: Date.now(), sequence: 1 };
    expect(isContentNetworkAttempt(attempt)).toBe(true);
    expect(isContentNetworkAttempt({ ...attempt, browserObservation: "onBeforeRequest" })).toBe(false);
    const event = makeNetworkEvent(1, { evidence, browserObservation: "onBeforeRequest" });
    expect(isNetworkEvent(event)).toBe(true);
    for (const override of [{ requestApi: "websocket" }, { evidence: { ...evidence, action: "cancelled" } },
      { evidence: undefined }, { frameId: -1 }, { payloadType: "readable_stream" },
      { coverageFlags: ["destination_unverified"] }, { coverageFlags: ["wrapper_tampered"] },
      { browserObservation: "delivered" }])
      expect(isNetworkEvent({ ...event, ...override })).toBe(false);
  });
  it("only enriches retained and authorized records without replacing page provenance", async () => {
    const store = new ChromeStorageMonitoringStore(createMemoryStorage());
    const event = makeNetworkEvent(1, { evidence, timestamp: Date.now() });
    await store.appendNetworkEvents([event]);
    await store.observeExistingRequest(event.eventId, () => false);
    await store.setOriginPaused(event.pageOrigin, true);
    await store.observeExistingRequest(event.eventId, () => true);
    expect((await store.getState()).networkEvents).toEqual([event]);
    await store.setOriginPaused(event.pageOrigin, false);
    await store.observeExistingRequest(event.eventId, () => true);
    expect((await store.getState()).networkEvents).toEqual([{ ...event, browserObservation: "onBeforeRequest" }]);
    await store.clearAllHistory();
    await store.observeExistingRequest(event.eventId, () => true);
    expect((await store.getState()).networkEvents).toEqual([]);
  });
});

describe("WS1 ChromeStorageMonitoringStore", () => {
  it("initializes default state and recovers cleanly from corrupted storage", async () => {
    const emptyStore = new ChromeStorageMonitoringStore(createMemoryStorage());
    const initial = await emptyStore.getState(1_700_000_000_000);

    expect(initial).toEqual({
      capacityEvictions: 0,
      legacyNetworkLoss: 0,
      schemaVersion: 1,
      globalEnabled: true,
      pausedOrigins: [],
      authorizedOrigins: [],
      retentionMs: MONITORING_DEFAULT_RETENTION_MS,
      maxEvents: MONITORING_MAX_EVENTS,
      events: [],
      droppedEventCount: 0,
      recordedLimitations: [],
      maxNetworkEvents: MONITORING_MAX_NETWORK_EVENTS,
      networkEvents: [],
      droppedNetworkEventCount: 0,
    });

    const corruptStorage = createMemoryStorage({
      [MONITORING_STORAGE_KEY]: {
        broken: true,
        events: [{ rawValue: "leak" }],
      },
    });
    const recoveredStore = new ChromeStorageMonitoringStore(corruptStorage);
    const recovered = await recoveredStore.getState(1_700_000_000_000);
    expect(recovered.globalEnabled).toBe(false);
    expect(recovered.events).toEqual([]);
    expect(recovered.maxEvents).toBe(500);

    const persistedAfterRecovery = corruptStorage.rawData.get(
      MONITORING_STORAGE_KEY,
    );
    expect(persistedAfterRecovery).toEqual(recovered);
    expect(JSON.stringify(persistedAfterRecovery)).not.toContain("rawValue");
    expect(JSON.stringify(persistedAfterRecovery)).not.toContain("broken");
  });

  it("keeps paused sites when history is lost, malformed or disagrees with consent", async () => {
    for (const broken of [undefined, { broken: true }, { pausedOrigins: [], globalEnabled: true }]) {
      const storage = createMemoryStorage();
      const store = new ChromeStorageMonitoringStore(storage);
      const site = "https://paused.example";
      const state = await store.setOriginPaused(site, true);
      expect(storage.rawData.get(CONSENT_KEY)).toEqual({
        globalEnabled: true, pausedOrigins: [site],
      });
      storage.rawData.set(MONITORING_STORAGE_KEY,
        broken && "globalEnabled" in broken ? { ...state, ...broken } : broken);
      const restarted = new ChromeStorageMonitoringStore(storage);
      expect(await restarted.getState()).toMatchObject({ globalEnabled: false, pausedOrigins: [site] });
      await restarted.clearAllHistory();
      expect(await restarted.getState()).toMatchObject({ globalEnabled: false, pausedOrigins: [site] });
      expect(await restarted.setGlobalEnabled(true)).toMatchObject({ globalEnabled: true, pausedOrigins: [site] });
    }
  });

  it("rechecks consent inside the serialized writes after a pause", async () => {
    const now = 1_700_000_000_010;
    const store = new ChromeStorageMonitoringStore(createMemoryStorage());
    await store.setOriginPaused(makeFieldEvent(1).pageOrigin, true, now);
    await expect(store.appendEvents([makeFieldEvent(1)], now, true)).rejects.toThrow(/paused/);
    await store.setGlobalEnabled(false, now);
    await expect(store.appendNetworkEvents([makeNetworkEvent(1)], now, true)).rejects.toThrow(/paused/);
    expect(await store.getState(now)).toMatchObject({ events: [], networkEvents: [] });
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

    const originCleared = await store.clearOriginHistory(
      "https://a.example",
      now,
    );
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

    const captureError = async (
      fn: () => Promise<unknown>,
    ): Promise<string> => {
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

    const normalized = normalizeContentInteractionsFromSender(
      batch,
      sender,
      now,
    );
    expect(normalized.ok).toBe(true);
    if (!normalized.ok) {
      throw new Error("Expected normalization to succeed");
    }

    await store.appendEvents(normalized.events, now);
    const serialized = JSON.stringify(
      storage.rawData.get(MONITORING_STORAGE_KEY),
    );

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

  describe("getChromeSessionHistoryAdapter", () => {
    afterEach(() => {
      delete (globalThis as { chrome?: unknown }).chrome;
    });

    it("returns undefined when chrome.storage is unavailable and delegates get/set when mocked", async () => {
      expect(getChromeSessionHistoryAdapter()).toBeUndefined();

      const get = vi.fn(() =>
        Promise.resolve({ [MONITORING_STORAGE_KEY]: {} }),
      );
      const set = vi.fn(() => Promise.resolve());
      (globalThis as { chrome?: unknown }).chrome = {
        storage: {
          session: { get, set },
          local: { get, set },
        },
      };

      const adapter = getChromeSessionHistoryAdapter();
      expect(adapter).toBeDefined();
      await adapter?.get(MONITORING_STORAGE_KEY);
      await adapter?.set({ test: true });

      expect(get).toHaveBeenCalledWith(MONITORING_STORAGE_KEY);
      expect(set).toHaveBeenCalledWith({
        test: true,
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
    expect(afterClear.recordedLimitations).toHaveLength(
      MAX_RECORDED_LIMITATIONS,
    );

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

  it("enforces separate 500-item FIFO and 24h TTL on networkEvents and migrates M1 state losslessly", async () => {
    const now = 2_000_000_000_000;
    const m1Storage = createMemoryStorage({
      [MONITORING_STORAGE_KEY]: {
        schemaVersion: 1,
        globalEnabled: true,
        pausedOrigins: ["https://paused.example"],
        authorizedOrigins: ["https://auth.example"],
        retentionMs: MONITORING_DEFAULT_RETENTION_MS,
        maxEvents: MONITORING_MAX_EVENTS,
        events: [makeFieldEvent(1, { timestamp: now - 500 })],
        droppedEventCount: 3,
        recordedLimitations: [
          { limitationId: "lim_m1_001", timestamp: now - 500 },
        ],
      },
    });
    const store = new ChromeStorageMonitoringStore(m1Storage);
    const migrated = await store.getState(now);

    expect(migrated.events).toHaveLength(1);
    expect(migrated.pausedOrigins).toEqual(["https://paused.example"]);
    expect(migrated.authorizedOrigins).toEqual(["https://auth.example"]);
    expect(migrated.droppedEventCount).toBe(3);
    expect(migrated.recordedLimitations).toHaveLength(1);
    expect(migrated.maxNetworkEvents).toBe(MONITORING_MAX_NETWORK_EVENTS);
    expect(migrated.networkEvents).toEqual([]);
    expect(migrated.droppedNetworkEventCount).toBe(0);

    const expired = makeNetworkEvent(999, {
      timestamp: now - MONITORING_DEFAULT_RETENTION_MS - 1,
    });
    const batch = [
      expired,
      ...Array.from({ length: 520 }, (_, i) =>
        makeNetworkEvent(i + 1, { timestamp: now - 1_000 + i }),
      ),
    ];
    const appended = await store.appendNetworkEvents(batch, now);

    expect(appended.recordedCount).toBe(520);
    expect(appended.state.networkEvents).toHaveLength(500);
    expect(appended.state.networkEvents[0]?.eventId).toBe("net_000021");
    expect(appended.state.networkEvents[499]?.eventId).toBe("net_000520");
    expect(appended.state.capacityEvictions).toBe(20);
    // M1 events, pauses, grants, and limitations stay completely untouched
    expect(appended.state.events).toHaveLength(1);
    expect(appended.state.events[0]?.eventId).toBe("evt_000001");
    expect(appended.state.pausedOrigins).toEqual(["https://paused.example"]);
    expect(appended.state.authorizedOrigins).toEqual(["https://auth.example"]);
  });

  it("rejects oversized NetworkEvent (>1024 UTF-8 bytes) and raw/forbidden network fields before persistence", async () => {
    const store = new ChromeStorageMonitoringStore(createMemoryStorage());
    const now = 1_700_000_000_000;

    // Construct an oversized well-formed NetworkEvent (> MAX_NETWORK_EVENT_BYTES = 1024)
    const oversizedValidShape = makeNetworkEvent(1, {
      eventId: "n".repeat(64),
      destinationOrigin: `https://${"x".repeat(490)}.example`,
      pageOrigin: `https://${"y".repeat(400)}.example`,
      coverageFlags: [
        "late_injection",
        "wrapper_tampered",
        "early_buffer_overflow",
        "bridge_handshake_timeout",
        "destination_unverified",
        "missing_frame_id",
      ],
      timestamp: now,
    });
    expect(getSerializedUtf8Bytes(oversizedValidShape)).toBeGreaterThan(
      MAX_NETWORK_EVENT_BYTES,
    );

    const smallValid = makeNetworkEvent(2, { timestamp: now });
    const res = await store.appendNetworkEvents(
      [oversizedValidShape, smallValid],
      now,
    );
    expect(res.droppedOversizedCount).toBe(1);
    expect(res.recordedCount).toBe(1);
    expect(res.state.droppedNetworkEventCount).toBe(1);
    expect(res.state.networkEvents.map((e) => e.eventId)).toEqual([
      "net_000002",
    ]);

    // Forbidden raw body/keys/paths/queries/credentials throw without persisting
    for (const badCandidate of [
      { ...smallValid, eventId: "net_bad_body", body: "secret" },
      { ...smallValid, eventId: "net_bad_jkeys", jsonKeys: ["password"] },
      { ...smallValid, eventId: "net_bad_fkeys", formKeys: ["email"] },
      { ...smallValid, eventId: "net_bad_ukeys", searchParams: ["token"] },
      {
        ...smallValid,
        eventId: "net_bad_path",
        destinationOrigin: "https://collector.example/path",
      },
      {
        ...smallValid,
        eventId: "net_bad_query",
        destinationOrigin: "https://collector.example?token=1",
      },
      {
        ...smallValid,
        eventId: "net_bad_cred",
        destinationOrigin: "https://u:p@collector.example",
      },
    ]) {
      await expect(
        store.appendNetworkEvents([badCandidate], now),
      ).rejects.toThrow("Attempted to persist an invalid NetworkEvent.");
    }
  });

  it("enforces combined 1 MiB cap by evicting networkEvents only and protects non-M2 state if it alone exceeds 1 MiB", async () => {
    const now = 1_700_000_000_000;
    // Create M1 state with authorizedOrigins close to MAX_PERSISTED_STATE_BYTES (~990 KiB)
    const manyAuthorizedOrigins = Array.from(
      { length: 4000 },
      (_, i) =>
        `https://origin-${String(i).padStart(4, "0")}-${"a".repeat(220)}.example`,
    );
    const largeM1Storage = createMemoryStorage({
      [MONITORING_STORAGE_KEY]: {
        schemaVersion: 1,
        globalEnabled: false,
        pausedOrigins: ["https://paused.example"],
        authorizedOrigins: manyAuthorizedOrigins,
        retentionMs: MONITORING_DEFAULT_RETENTION_MS,
        maxEvents: MONITORING_MAX_EVENTS,
        events: [makeFieldEvent(1, { timestamp: now - 100 })],
        droppedEventCount: 2,
        recordedLimitations: [],
        maxNetworkEvents: MONITORING_MAX_NETWORK_EVENTS,
        networkEvents: [],
        droppedNetworkEventCount: 0,
      },
    });
    const baseBytes = getSerializedUtf8Bytes(
      largeM1Storage.rawData.get(MONITORING_STORAGE_KEY),
    );
    expect(baseBytes).toBeGreaterThan(950_000);
    expect(baseBytes).toBeLessThan(MAX_PERSISTED_STATE_BYTES);

    const store = new ChromeStorageMonitoringStore(largeM1Storage);
    // Append enough NetworkEvents (~330 bytes each) to exceed the remaining headroom of 1 MiB
    const largeNetBatch = Array.from({ length: 400 }, (_, i) =>
      makeNetworkEvent(i + 1, {
        timestamp: now - 500 + i,
        destinationOrigin: `https://collect-${String(i).padStart(3, "0")}.example`,
      }),
    );
    const stringify = vi.spyOn(JSON, "stringify");
    const result = await store.appendNetworkEvents(largeNetBatch, now);
    const fullSnapshots = stringify.mock.calls.filter(([value]) =>
      typeof value === "object" && value !== null && "networkEvents" in value).length;
    stringify.mockRestore();
    expect(fullSnapshots).toBeLessThanOrEqual(6);
    const dropped = result.state.capacityEvictions ?? 0;
    expect(dropped).toBeGreaterThan(250);
    expect(result.state.networkEvents).toEqual(largeNetBatch.slice(dropped));
    expect(getSerializedUtf8Bytes({ ...result.state, capacityEvictions: dropped - 1,
      networkEvents: largeNetBatch.slice(dropped - 1) })).toBeGreaterThan(MAX_PERSISTED_STATE_BYTES);

    expect(getSerializedUtf8Bytes(result.state)).toBeLessThanOrEqual(
      MAX_PERSISTED_STATE_BYTES,
    );
    expect(result.state.networkEvents.length).toBeLessThan(400);
    expect(result.state.capacityEvictions).toBeGreaterThan(0);
    // Must keep newest networkEvents (FIFO eviction)
    expect(
      result.state.networkEvents[result.state.networkEvents.length - 1]
        ?.eventId,
    ).toBe("net_000400");
    // M1 events, permissions, globalEnabled, and pausedOrigins must never be evicted
    expect(result.state.events.map((e) => e.eventId)).toEqual(["evt_000001"]);
    expect(result.state.authorizedOrigins).toHaveLength(4000);
    expect(result.state.globalEnabled).toBe(false);
    expect(result.state.pausedOrigins).toEqual(["https://paused.example"]);

    // Now simulate non-M2 state alone exceeding 1 MiB (> 1,048,576 bytes)
    const hugeOrigins = Array.from(
      { length: 4500 },
      (_, i) =>
        `https://huge-${String(i).padStart(4, "0")}-${"b".repeat(220)}.example`,
    );
    const overCapStorage = createMemoryStorage({
      [MONITORING_STORAGE_KEY]: {
        schemaVersion: 1,
        globalEnabled: true,
        pausedOrigins: ["https://keep-me.example"],
        authorizedOrigins: hugeOrigins,
        retentionMs: MONITORING_DEFAULT_RETENTION_MS,
        maxEvents: MONITORING_MAX_EVENTS,
        events: [makeFieldEvent(99, { timestamp: now - 50 })],
        droppedEventCount: 1,
        recordedLimitations: [],
        maxNetworkEvents: MONITORING_MAX_NETWORK_EVENTS,
        networkEvents: [],
        droppedNetworkEventCount: 0,
      },
    });
    expect(
      getSerializedUtf8Bytes(
        overCapStorage.rawData.get(MONITORING_STORAGE_KEY),
      ),
    ).toBeGreaterThan(MAX_PERSISTED_STATE_BYTES);

    const overCapStore = new ChromeStorageMonitoringStore(overCapStorage);
    await expect(
      overCapStore.appendNetworkEvents(
        [makeNetworkEvent(1, { timestamp: now })],
        now,
      ),
    ).rejects.toThrow("combined storage size limit");

    // Existing M1 state and settings remain completely intact in storage
    const preserved = overCapStorage.rawData.get(MONITORING_STORAGE_KEY) as {
      events: FieldEvent[];
      pausedOrigins: string[];
      authorizedOrigins: string[];
      networkEvents: NetworkEvent[];
    };
    expect(preserved.events.map((e) => e.eventId)).toEqual(["evt_000099"]);
    expect(preserved.pausedOrigins).toEqual(["https://keep-me.example"]);
    expect(preserved.authorizedOrigins).toHaveLength(4500);
    expect(preserved.networkEvents).toEqual([]);
  });

  it("enforces combined 1 MiB byte cap across M1 write paths without losing M1 mutations", async () => {
    const now = 1_700_000_000_000;
    const baseOrigins = Array.from(
      { length: 3800 },
      (_, i) =>
        `https://m1cap-${String(i).padStart(4, "0")}-${"c".repeat(220)}.example`,
    );
    const seedNetwork = Array.from({ length: 300 }, (_, i) =>
      makeNetworkEvent(i + 1, {
        timestamp: now - 500 + i,
        destinationOrigin: `https://net-${String(i).padStart(3, "0")}.example`,
      }),
    );

    const storage = createMemoryStorage({
      [MONITORING_STORAGE_KEY]: {
        schemaVersion: 1,
        globalEnabled: true,
        pausedOrigins: [],
        authorizedOrigins: baseOrigins,
        retentionMs: MONITORING_DEFAULT_RETENTION_MS,
        maxEvents: MONITORING_MAX_EVENTS,
        events: [],
        droppedEventCount: 0,
        recordedLimitations: [],
        maxNetworkEvents: MONITORING_MAX_NETWORK_EVENTS,
        networkEvents: seedNetwork,
        droppedNetworkEventCount: 0,
      },
    });
    const store = new ChromeStorageMonitoringStore(storage);

    // Grow M1 events, pausedOrigins, and limitations near the 1 MiB ceiling -> must trim networkEvents, never M1 state
    await store.appendEvents(
      Array.from({ length: 200 }, (_, i) =>
        makeFieldEvent(i + 1, {
          timestamp: now - 200 + i,
          pageOrigin: `https://field-${String(i).padStart(3, "0")}.example`,
        }),
      ),
      now,
    );
    await store.setOriginPaused("https://pause-stay.example", true, now + 1);
    await store.setGlobalEnabled(false, now + 2);
    await store.recordLimitation(
      {
        limitationId: "lim_cap_0001",
        droppedCount: 1,
        clientTimestamp: now + 2,
      },
      now + 2,
    );
    await store.syncAuthorizedOrigins(
      [...baseOrigins, "https://extra-authorized.example"],
      now + 3,
    );

    const persisted = storage.rawData.get(MONITORING_STORAGE_KEY);
    expect(getSerializedUtf8Bytes(persisted)).toBeLessThanOrEqual(
      MAX_PERSISTED_STATE_BYTES,
    );

    const finalState = await store.getState(now + 4);
    expect(finalState.events).toHaveLength(200);
    expect(finalState.pausedOrigins).toEqual(["https://pause-stay.example"]);
    expect(finalState.globalEnabled).toBe(false);
    expect(finalState.authorizedOrigins).toContain(
      "https://extra-authorized.example",
    );
    expect(finalState.networkEvents.length).toBeGreaterThan(0);
    expect(finalState.networkEvents.length).toBeLessThan(300);
    expect(finalState.capacityEvictions).toBeGreaterThan(0);

    // When non-M2 state alone exceeds 1 MiB, M1 mutation still succeeds with networkEvents cleared
    const oversizedM1Origins = Array.from(
      { length: 4500 },
      (_, i) =>
        `https://over-${String(i).padStart(4, "0")}-${"d".repeat(220)}.example`,
    );
    const overStore = new ChromeStorageMonitoringStore(
      createMemoryStorage({
        [MONITORING_STORAGE_KEY]: {
          schemaVersion: 1,
          globalEnabled: true,
          pausedOrigins: [],
          authorizedOrigins: oversizedM1Origins,
          retentionMs: MONITORING_DEFAULT_RETENTION_MS,
          maxEvents: MONITORING_MAX_EVENTS,
          events: [makeFieldEvent(1, { timestamp: now })],
          droppedEventCount: 0,
          recordedLimitations: [],
          maxNetworkEvents: MONITORING_MAX_NETWORK_EVENTS,
          networkEvents: [makeNetworkEvent(1, { timestamp: now })],
          droppedNetworkEventCount: 0,
        },
      }),
    );
    const updatedM1 = await overStore.setOriginPaused(
      "https://preserved-pause.example",
      true,
      now + 5,
    );
    expect(updatedM1.pausedOrigins).toEqual([
      "https://preserved-pause.example",
    ]);
    expect(updatedM1.events).toHaveLength(1);
    expect(updatedM1.networkEvents).toEqual([]);
    expect(updatedM1.capacityEvictions).toBe(1);
  });

  it("recovers valid M1 data from partially migrated M1/M2 storage while rejecting unsafe records", async () => {
    const now = 1_700_000_000_000;
    const partialStorage = createMemoryStorage({
      [MONITORING_STORAGE_KEY]: {
        schemaVersion: 1,
        globalEnabled: false,
        pausedOrigins: ["https://paused.example"],
        authorizedOrigins: ["https://auth.example"],
        retentionMs: MONITORING_DEFAULT_RETENTION_MS,
        maxEvents: MONITORING_MAX_EVENTS,
        events: [makeFieldEvent(1, { timestamp: now - 500 })],
        droppedEventCount: 4,
        recordedLimitations: [
          { limitationId: "lim_partial_1", timestamp: now - 100 },
        ],
        // Partial M2 fields: networkEvents present without maxNetworkEvents/droppedNetworkEventCount,
        // including one malformed raw-body network entry alongside one valid NetworkEvent.
        networkEvents: [
          makeNetworkEvent(10, { timestamp: now - 200 }),
          {
            ...makeNetworkEvent(11, { timestamp: now - 150 }),
            rawBody: "leak",
          },
        ],
      },
    });

    const store = new ChromeStorageMonitoringStore(partialStorage);
    const recovered = await store.getState(now);

    expect(recovered.globalEnabled).toBe(false);
    expect(recovered.pausedOrigins).toEqual(["https://paused.example"]);
    expect(recovered.authorizedOrigins).toEqual(["https://auth.example"]);
    expect(recovered.events.map((e) => e.eventId)).toEqual(["evt_000001"]);
    expect(recovered.droppedEventCount).toBe(4);
    expect(recovered.recordedLimitations).toHaveLength(1);
    expect(recovered.maxNetworkEvents).toBe(MONITORING_MAX_NETWORK_EVENTS);
    expect(recovered.networkEvents.map((e) => e.eventId)).toEqual([
      "net_000010",
    ]);
    expect(recovered.droppedNetworkEventCount).toBe(1);
    expect(
      JSON.stringify(partialStorage.rawData.get(MONITORING_STORAGE_KEY)),
    ).not.toContain("rawBody");

    // Non-array networkEvents or corrupted M1 FieldEvent still resets cleanly
    const corruptPartial = createMemoryStorage({
      [MONITORING_STORAGE_KEY]: {
        schemaVersion: 1,
        globalEnabled: true,
        pausedOrigins: [],
        authorizedOrigins: [],
        retentionMs: MONITORING_DEFAULT_RETENTION_MS,
        maxEvents: MONITORING_MAX_EVENTS,
        events: [makeFieldEvent(1, { timestamp: now - 500 })],
        networkEvents: "not-an-array",
      },
    });
    const resetStore = new ChromeStorageMonitoringStore(corruptPartial);
    const afterReset = await resetStore.getState(now);
    expect(afterReset.events).toEqual([]);
    expect(afterReset.networkEvents).toEqual([]);
  });
});

describe("Weekly privacy summary", () => {
  const week = 7 * MONITORING_DEFAULT_RETENTION_MS;
  const now = new Date(2026, 0, 2, 12).getTime();
  const start = new Date(2025, 11, 27).getTime();

  it("uses seven local dates across New Year and excludes future events", () => {
    const calls = [start - 1, start, now, now + 1].map((timestamp, i) =>
      makeNetworkEvent(i + 1, { timestamp }),
    );
    const summary = summarizeWeek([], calls, now, week);
    expect(summary.days.map((d) => d.counts.attempts)).toEqual([
      1, 0, 0, 0, 0, 0, 1,
    ]);
    expect(summary.days[1]?.saved).toBe(false);
    expect(summary.totals.attempts).toBe(2);
    expect(summarizeWeek([], calls, now, 3600000).totals.attempts).toBe(1);
  });

  it("keeps read-only days separate from matching attempts and unknown destinations", () => {
    const summary = summarizeWeek(
      [
        makeFieldEvent(1, { timestamp: start, eventType: "script_read" }),
        makeFieldEvent(2, { timestamp: start }),
      ],
      [
        makeNetworkEvent(1, {
          timestamp: now,
          evidence: {
            category: "email",
            action: "cancelled",
            timing: "before",
          },
        }),
        makeNetworkEvent(2, {
          timestamp: now,
          destinationOrigin: null,
          evidence: {
            category: "none",
            action: "unverified",
            timing: "unknown",
          },
        }),
        makeNetworkEvent(3, {
          timestamp: now,
          pageOrigin: "https://other.invalid",
        }),
      ],
      now,
      week,
    );
    expect(summary.days[0]?.saved).toBe(true);
    expect(summary.totals).toEqual({
      reads: 1,
      attempts: 3,
      matches: 1,
      stops: 1,
    });
    expect(summary.unknown).toBe(1);
    expect(summary.destinations).toEqual([["https://collector.example", 2]]);
    expect(summary.sources).toEqual([["https://example.com", 1]]);
  });

  it("preserves a six-day-old request only while seven-day retention is enabled", async () => {
    const store = new ChromeStorageMonitoringStore(createMemoryStorage());
    await store.setRetention(week);
    const time = Date.now();
    await store.appendNetworkEvents(
      [
        makeNetworkEvent(1, {
          timestamp: time - 6 * MONITORING_DEFAULT_RETENTION_MS,
        }),
      ],
      time,
    );
    expect((await store.getState(time)).networkEvents).toHaveLength(1);
    await store.setRetention(MONITORING_DEFAULT_RETENTION_MS);
    await store.setRetention(week);
    expect((await store.getState(time)).networkEvents).toHaveLength(0);
  });
});

describe("Privacy report exports", () => {
  const start = new Date(2026, 0, 1).getTime();
  const end = new Date(2026, 0, 2).getTime();
  const week = 7 * 86400000;
  const rows = [
    makeFieldEvent(1, { timestamp: start - 1 }),
    makeFieldEvent(2, { timestamp: start, eventType: "script_read" }),
    makeNetworkEvent(3, {
      timestamp: end - 1,
      destinationOrigin: "https://www.google-analytics.com",
      evidence: { category: "email", categories: ["email", "phone"],
        sources: [["body"], ["query_base64"]],
        editIds: ["evt_000001", null], timing: "before", action: "cancelled" },
    }),
    makeNetworkEvent(4, { timestamp: end, destinationOrigin: null }),
  ];
  it("clips comparison periods to local dates, retention and the current time", () => {
    const day = summarizeReport(rows, "2026-01-01", "2026-01-01", end, week);
    expect(day.comparison).toMatchObject({ start, end: end - 1, earlier: { attempts: 0 },
      later: { attempts: 1, beforeSubmitMatches: 1 } });
    expect(day.comparison?.destinations).toHaveLength(1);
    const hour = summarizeReport(rows, "2026-01-01", "2026-01-02", end, 3600000);
    expect(hour.comparison).toMatchObject({ start: end - 3600000, midpoint: end - 1800000, end,
      later: { attempts: 2 } });
    expect(summarizeReport(rows, "", "", end, week).comparison).toBeUndefined();
  });

  it("includes both edges of the local day and leaves out identifiers", () => {
    const data = summarizeReport(rows, "2026-01-01", "2026-01-01", end, week);
    expect(data.totals).toEqual({
      attempts: 1,
      matches: 1,
      reportedStops: 1,
      reads: 1,
      formActions: 0,
      records: 2,
    });
    expect(data.trackers[0]?.name).toBe("Google Analytics");
    expect(JSON.stringify(data)).toContain('"categories":["email","phone"]');
    expect(JSON.stringify(data)).toContain('"sources":[["body"],["query_base64"]]');
    expect(JSON.stringify(data)).toContain('"payloadType":"json_like"');
    expect(JSON.stringify(data)).not.toMatch(
      /tabId|frameId|eventId|fieldId|sequence|editIds|evt_000001/,
    );
  });
  it("respects retention and future boundaries across days", () => {
    const data = summarizeReport(
      [...rows, makeFieldEvent(5, { timestamp: end + 1 })],
      "2025-12-31",
      "2026-01-02",
      end,
      end - start,
    );
    expect(data.daily.map((d) => d.records)).toEqual([2, 1]);
    expect(data.destinations).toContainEqual({
      origin: null,
      attempts: 1,
      matches: 0,
    });
    expect(
      summarizeReport(rows, "2026-01-02", "2026-01-01", end, week).events,
    ).toEqual([]);
  });
});

it("skips annotation callbacks for ineligible attempts while still disqualifying competing pairs", () => {
  vi.useFakeTimers();
  try {
    const notify = vi.fn();
    const pending = new RequestCorrelation(notify);
    const scope = reduceRequest({
      tabId: 1,
      frameId: 0,
      documentId: "document",
      documentLifecycle: "active",
      type: "xmlhttprequest",
      method: "POST",
      initiator: "https://example.com",
      url: "https://collector.example/api",
    });
    if (!scope) throw Error("Missing fixture");

    const nonMatch = makeNetworkEvent(1, {
      evidence: { category: "none", action: "observed", timing: "unknown" },
    });
    const cancelled = makeNetworkEvent(2, {
      evidence: { category: "email", action: "cancelled", timing: "before" },
    });
    const eligible = makeNetworkEvent(3, {
      evidence: { category: "email", action: "observed", timing: "before" },
    });

    pending.page(nonMatch, "document", Date.now());
    pending.add(scope);
    vi.advanceTimersByTime(800);
    expect(notify).not.toHaveBeenCalled();

    pending.page(cancelled, "document", Date.now());
    pending.add(scope);
    vi.advanceTimersByTime(800);
    expect(notify).not.toHaveBeenCalled();

    // An ineligible call in the same window must still disqualify a competing eligible match.
    pending.page(nonMatch, "document", Date.now());
    pending.page(eligible, "document", Date.now());
    pending.add(scope);
    vi.advanceTimersByTime(800);
    expect(notify).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it("writes a durable pause before removing legacy records and fails closed on interruption", async () => {
  const order: string[] = [];
  const sessionGet = vi.fn();
  const storage = {
    local: {
      getKeys: () => Promise.resolve([MONITORING_STORAGE_KEY]),
      get: () => Promise.resolve({}),
      set: (values: Record<string, unknown>) => {
        expect(values.pss_startup_v2).toEqual({review: true, retentionMs: MONITORING_DEFAULT_RETENTION_MS});
        order.push("pause");
        return Promise.resolve();
      },
      remove: () => {
        order.push("remove");
        return Promise.reject(new Error("interrupted"));
      },
    },
    session: {get: sessionGet},
  };
  await expect(preparePrivateSession(storage as unknown as typeof chrome.storage)).rejects.toThrow("interrupted");
  expect(order).toEqual(["pause", "remove"]);
  expect(sessionGet).not.toHaveBeenCalled();
});
