import { describe, expect, it, vi } from "vitest";
import { clearObservation, startObservation } from "../extension/src/background/network-handler";
import {
  PermissionsManager,
  checkPersistentOriginSupport,
  extractSingleOriginsFromPatterns,
  isMonitorableOrigin,
  resolveSiteAccessAndStatus,
  type ChromePermissionsAdapter,
} from "../extension/src/background/permissions.js";
import {
  handleExtensionInstalled,
  handleMonitoringMessage,
  networkMessage,
  resetServiceWorkerListenersForTesting,
  handleTabRemovedCleanup,
  handleTabUpdatedCleanup,
  isExtensionUiSender,
  type MonitoringServiceDeps,
} from "../extension/src/background/service-worker.js";
import {
  ChromeStorageMonitoringStore,
  type StorageAreaAdapter,
} from "../extension/src/storage/monitoring-store.js";
import {
  ChromeSessionMonitoringStore,
  MAX_CLEANUP_EPOCH_ENTRIES,
  SESSION_STORAGE_KEY,
} from "../extension/src/storage/session-store.js";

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

function createFakePermissions(
  initialOrigins: readonly string[] = [],
): ChromePermissionsAdapter & { granted: Set<string> } {
  const granted = new Set(initialOrigins);
  return {
    granted,
    getAll: () => Promise.resolve({ origins: [...granted] }),
    contains: (query) =>
      Promise.resolve(
        (query.origins ?? []).every((origin) => granted.has(origin)),
      ),
    remove: (query) => {
      for (const origin of query.origins ?? []) {
        granted.delete(origin);
      }
      return Promise.resolve(true);
    },
  };
}

function makeTab(
  overrides: Partial<chrome.tabs.Tab> = {},
): chrome.tabs.Tab {
  return {
    id: 10,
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
    url: "https://example.com/form?token=secret",
    ...overrides,
  } as chrome.tabs.Tab;
}

const UI_SENDER: chrome.runtime.MessageSender = {
  id: "ext-id-1",
  origin: "chrome-extension://ext-id-1",
  url: "chrome-extension://ext-id-1/popup.html",
};

function makeTestEnv(options: {
  grantedOrigins?: readonly string[];
  tabs?: Map<number, chrome.tabs.Tab>;
  activeWindowTabs?: readonly chrome.tabs.Tab[];
  hasMonitoringCapability?: boolean;
  now?: number;
} = {}) {
  const localStorage = createMemoryStorage();
  const sessionStorage = createMemoryStorage();
  const monitoringStore = new ChromeStorageMonitoringStore(localStorage);
  const sessionStore = new ChromeSessionMonitoringStore(sessionStorage);
  const permissions = createFakePermissions(options.grantedOrigins ?? []);
  const permissionsManager = new PermissionsManager(permissions, monitoringStore);
  const tabsMap = options.tabs ?? new Map([[10, makeTab({ id: 10 })]]);
  const now = options.now ?? 1_700_000_000_000;

  const deps: MonitoringServiceDeps = {
    runtimeId: "ext-id-1",
    monitoringStore,
    sessionStore,
    permissionsManager,
    tabs: {
      get: (tabId: number) => {
        const found = tabsMap.get(tabId);
        return found
          ? Promise.resolve(found)
          : Promise.reject(new Error("Tab not found"));
      },
      query: () => {
        if (options.activeWindowTabs !== undefined) {
          return Promise.resolve([...options.activeWindowTabs]);
        }
        return Promise.resolve(
          [...tabsMap.values()].filter((tab) => tab.active),
        );
      },
    },
    hasMonitoringCapability: options.hasMonitoringCapability ?? false,
    now: () => now,
  };

  return {
    deps,
    localStorage,
    sessionStorage,
    monitoringStore,
    sessionStore,
    permissions,
    permissionsManager,
    tabsMap,
    now,
  };
}

it("restricts observation diagnostics and repairs a lost listener without duplicates", async () => {
  const { deps } = makeTestEnv();
  const message = { type: "PSS_OBSERVATION_STATUS" };
  const check = () => networkMessage(message, UI_SENDER, deps);
  let registered = false;
  const contains = vi.fn().mockResolvedValue(false);
  const addListener = vi.fn(() => { registered = true; });
  const listener = { addListener, hasListener: () => registered,
    removeListener: () => { registered = false; } };
  vi.stubGlobal("chrome", { permissions: { contains }, webRequest: { onBeforeRequest: listener } });
  try {
    expect(await networkMessage(message, { id: UI_SENDER.id, tab: makeTab(),
      origin: "https://example.com" }, deps)).toBe(false);
    expect(contains).not.toHaveBeenCalled();
    expect(await check()).toBe("off");
    expect(addListener).not.toHaveBeenCalled();
    contains.mockResolvedValue(true);
    vi.stubGlobal("chrome", { permissions: { contains } });
    expect(await check()).toBe("unavailable");
    vi.stubGlobal("chrome", { permissions: { contains }, webRequest: { onBeforeRequest: listener } });
    addListener.mockImplementationOnce(() => { throw new Error("API unavailable"); });
    expect(await check()).toBe("unavailable");
    expect(await check()).toBe("waiting");
    expect(await check()).toBe("waiting");
    expect(addListener).toHaveBeenCalledTimes(2);
    registered = false;
    expect(await check()).toBe("waiting");
    expect(addListener).toHaveBeenCalledTimes(3);
    contains.mockResolvedValue(false);
    expect(await check()).toBe("off");
    expect(registered).toBe(false);
  } finally {
    resetServiceWorkerListenersForTesting();
    vi.unstubAllGlobals();
  }
});

it("bounds storage work across eight simulated hours of network bursts", async () => {
  const origin = "https://example.com";
  const env = makeTestEnv({ grantedOrigins: [origin + "/*"] });
  const sender = { id: "ext-id-1", tab: makeTab(), frameId: 0, documentId: "document", origin };
  await handleMonitoringMessage({ type: "FIELD_MONITOR_READY" }, sender, env.deps);
  vi.useFakeTimers();
  vi.stubGlobal("chrome", { storage: { session: { get: () => Promise.resolve({ ["diagnostics:" + origin]: true }) } } });
  const writes = vi.spyOn(env.localStorage, "set");
  const reads = vi.spyOn(env.localStorage, "get");
  const sessionReads = vi.spyOn(env.sessionStorage, "get");
  let sequence = 0;
  const report = () => networkMessage({ type: "PSS_RECORD", attempt: {
    eventId: "page_attempt", timestamp: Date.now(), sequence: ++sequence,
    requestApi: "fetch", method: "POST", destinationOrigin: origin,
    payloadType: "text", bodyByteLength: 10, inspectionStatus: "inspected_metadata",
    evidence: { category: "none", timing: "unknown", action: "observed" },
  } }, sender, env.deps);
  try {
    for (let wave = 0; wave < 96; wave++) {
      const reports = Array.from({length: 20}, report);
      await vi.advanceTimersByTimeAsync(300000);
      expect((await Promise.all(reports)).every(ok => ok === true)).toBe(true);
    }
    expect(writes).toHaveBeenCalledTimes(96);
    // The memory adapter reads history and consent separately, twice per wave.
    expect(reads).toHaveBeenCalledTimes(96 * 4);
    expect(sessionReads).toHaveBeenCalledTimes(96 * 2);
    const state = await env.monitoringStore.getState();
    expect(state.networkEvents).toHaveLength(500);
    expect(state.capacityEvictions).toBe(1420);
    expect(state.droppedNetworkEventCount).toBe(0);
    expect(state.networkEvents.map(e => e.sequence)).toEqual(
      Array.from({length: 500}, (_, i) => 1421 + i));
    const delayed = report();
    await vi.advanceTimersByTimeAsync(1);
    await env.monitoringStore.clearAllHistory();
    await vi.advanceTimersByTimeAsync(10);
    expect(await delayed).toBe(false);
    expect((await env.monitoringStore.getState()).networkEvents).toEqual([]);
    const paused = report().catch(() => false);
    await vi.advanceTimersByTimeAsync(1);
    await env.monitoringStore.setOriginPaused(origin, true);
    await vi.advanceTimersByTimeAsync(10);
    expect(await paused).toBe(false);
    expect((await env.monitoringStore.getState()).networkEvents).toEqual([]);
    await env.monitoringStore.setOriginPaused(origin, false);
    writes.mockRejectedValueOnce(new Error("write failed"));
    const failure = Promise.allSettled([report(), report()]);
    await vi.advanceTimersByTimeAsync(10);
    expect((await failure).map(r => r.status)).toEqual(["rejected", "rejected"]);
    const recovered = report();
    await vi.advanceTimersByTimeAsync(10);
    expect(await recovered).toBe(true);
    expect((await env.monitoringStore.getState()).networkEvents).toHaveLength(1);
    env.permissions.granted.clear();
    expect(await report()).toBe(false);
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
}, 20000);

it("does not reuse pending tab authorization across removal", async () => {
  const {sessionStore, sessionStorage} = makeTestEnv();
  const site = "https://example.com";
  await sessionStore.addActiveTab(10, site);
  const reads = vi.spyOn(sessionStorage, "get");
  const before = Array.from({length: 50}, () => sessionStore.hasActiveTab(10, site));
  const removal = sessionStore.removeTab(10);
  const after = sessionStore.hasActiveTab(10, site);
  expect((await Promise.all(before)).every(Boolean)).toBe(true);
  await removal;
  expect(await after).toBe(false);
  expect(reads).toHaveBeenCalledTimes(3);
});

it("invalidates a pending browser annotation when host access changes during the permission check", async () => {
  const origin = "https://example.com";
  const env = makeTestEnv({ grantedOrigins: [origin + "/*"] });
  const sender = { id: "ext-id-1", tab: makeTab(), frameId: 0, documentId: "document", origin };
  await handleMonitoringMessage({ type: "FIELD_MONITOR_READY" }, sender, env.deps);
  let observe!: (details: unknown) => void;
  let finish!: (granted: boolean) => void;
  const pending = new Promise<boolean>(resolve => { finish = resolve; });
  const contains = vi.fn(() => pending);
  vi.useFakeTimers();
  vi.stubGlobal("chrome", {
    storage: { session: { get: () => Promise.resolve({}) } },
    permissions: { contains },
    webRequest: { onBeforeRequest: {
      addListener: (fn: typeof observe) => { observe = fn; },
      hasListener: () => Boolean(observe), removeListener: vi.fn(),
    } },
  });
  try {
    expect(startObservation(() => Promise.resolve(env.deps))).toBe(true);
    const attempt = {
      eventId: "page_attempt", timestamp: Date.now(), sequence: 1, requestApi: "fetch",
      method: "POST", destinationOrigin: origin, payloadType: "text", bodyByteLength: 10,
      inspectionStatus: "inspected_metadata", evidence: { category: "email", categories: ["email"],
        editIds: ["evt_000001"], timing: "before", action: "observed" },
    };
    const recording = networkMessage({ type: "PSS_RECORD", attempt }, sender, env.deps);
    await vi.advanceTimersByTimeAsync(10);
    expect(await recording).toBe(true);
    observe({ tabId: 10, frameId: 0, documentId: "document", documentLifecycle: "active",
      initiator: origin, url: origin + "/send", type: "xmlhttprequest", method: "POST" });
    await vi.advanceTimersByTimeAsync(800);
    expect(contains).toHaveBeenCalledWith({ permissions: ["webRequest"] });
    clearObservation();
    finish(true);
    await vi.advanceTimersByTimeAsync(0);
    const state = await env.monitoringStore.getState();
    expect(state.networkEvents).toHaveLength(1);
    expect(state.networkEvents[0]?.browserObservation).toBeUndefined();
  } finally {
    vi.useRealTimers();
    resetServiceWorkerListenersForTesting();
    vi.unstubAllGlobals();
  }
});

it("acknowledges only retained attempts and rejects contradictory policy reports", async () => {
  const origin = "https://example.com";
  const env = makeTestEnv({ grantedOrigins: [origin + "/*"] });
  const sender = {
    id: "ext-id-1", tab: makeTab(), frameId: 0, documentId: "document", origin,
  };
  await handleMonitoringMessage({ type: "FIELD_MONITOR_READY" }, sender, env.deps);
  const get = vi.fn().mockResolvedValue({});
  vi.stubGlobal("chrome", { storage: { session: { get } } });
  try {
    const attempt = {
      eventId: "page_attempt", timestamp: Date.now(), sequence: 1,
      requestApi: "fetch", method: "POST", destinationOrigin: origin,
      payloadType: "text", bodyByteLength: 10, inspectionStatus: "inspected_metadata",
      evidence: { category: "email", timing: "before", action: "observed",
        categories: ["email"], editIds: ["evt_000001"] },
    };
    expect(await networkMessage({type: "PSS_RECORD", attempt: {
      ...attempt, evidence: {category: "email", timing: "before", action: "observed"},
    }}, sender, env.deps)).toBe(false);
    const record = (action: string) => networkMessage({
      type: "PSS_RECORD", attempt: { ...attempt, evidence: { ...attempt.evidence, action } },
    }, sender, env.deps);
    expect(await record("cancelled")).toBe(false);
    expect(await record("observed")).toBe(true);
    get.mockResolvedValue({ ["protection:" + origin]: "strict" });
    expect(await record("observed")).toBe(false);
    expect(await record("allowed")).toBe(false);
    expect(await record("cancelled")).toBe(true);
    const state = await env.monitoringStore.getState();
    expect(state.networkEvents).toHaveLength(2);
    expect(state.networkEvents[0]?.trustProvenance).toBe("main_world_untrusted_page_telemetry");
    const append = vi.spyOn(env.monitoringStore, "appendNetworkEvents");
    append.mockResolvedValueOnce({state, recordedCount: 0, deduplicatedCount: 0, droppedOversizedCount: 1});
    expect(await record("cancelled")).toBe(false);
    append.mockResolvedValueOnce({state, recordedCount: 1, deduplicatedCount: 0, droppedOversizedCount: 0});
    expect(await record("cancelled")).toBe(false);
  } finally {
    vi.unstubAllGlobals();
  }
});

function makeFieldBatch(eventId = "evt_00000001", timestamp = 1_700_000_000_000) {
  return {
    type: "RECORD_FIELD_INTERACTIONS",
    interactions: [
      {
        eventId,
        fieldId: "f_1",
        controlKind: "input",
        fieldType: "email",
        sensitivityHint: "email",
        eventType: "input",
        inShadowDom: false,
        timestamp,
        sequence: 1,
      },
    ],
  };
}

describe("Document-scoped monitoring", () => {
  const parent = "https://example.com";
  const child = "https://embedded.example";
  const sender = (frameId: number, documentId: string, origin = parent) => ({
    id: "ext-id-1", tab: makeTab(), origin, frameId, documentId,
  });
  const ready = { type: "FIELD_MONITOR_READY" };
  const stop = { type: "FIELD_MONITOR_STOPPED" };

  it("never extends a temporary tab grant into a child even on the same origin", async () => {
    const { deps, sessionStore } = makeTestEnv();
    await sessionStore.addActiveTab(10, parent);
    expect((await handleMonitoringMessage(ready, sender(0, "document0"), deps)).ok).toBe(true);
    for (const origin of [parent, child]) {
      const frame = sender(1, "document1", origin);
      expect((await handleMonitoringMessage(ready, frame, deps)).ok).toBe(false);
      expect((await handleMonitoringMessage(makeFieldBatch(), frame, deps)).ok).toBe(false);
    }
    expect((await sessionStore.getState()).readyNetworkFrames).toHaveLength(1);
  });

  it.each(["stop", "replace"] as const)("rejects an in-flight child registration after %s", async operation => {
    const { deps, sessionStore, permissionsManager } = makeTestEnv({ grantedOrigins: [child + "/*"] });
    const old = sender(2, "document_old", child);
    const fresh = sender(2, "document_new", child);
    let resume!: (permission: boolean) => void;
    const deferred = new Promise<boolean>(resolve => { resume = resolve; });
    const permission = vi.spyOn(permissionsManager, "hasOriginPermission").mockReturnValueOnce(deferred);
    const delayed = handleMonitoringMessage(ready, old, deps);
    await vi.waitFor(() => { expect(permission).toHaveBeenCalled(); });
    if (operation === "stop") {
      await handleMonitoringMessage(stop, old, deps);
    } else {
      expect((await handleMonitoringMessage(ready, fresh, deps)).ok).toBe(true);
    }
    resume(true);
    expect((await delayed).ok).toBe(false);
    expect(await sessionStore.hasReadyNetworkFrame(10, 2, child, "document_old")).toBe(false);
    expect(await sessionStore.hasReadyNetworkFrame(10, 2, child, "document_new")).toBe(operation === "replace");
    expect((await handleMonitoringMessage(makeFieldBatch(), old, deps)).ok).toBe(false);
  });

  it("clears first and challenges only previous documents without restoring revoked access", async () => {
    const { deps, sessionStore, permissions } = makeTestEnv({grantedOrigins: [parent + "/*", child + "/*"]});
    const top = sender(0, "document_top");
    const embedded = sender(2, "document_child", child);
    for (const frame of [top, embedded, sender(3, "document_gone", child)])
      expect((await handleMonitoringMessage(ready, frame, deps)).ok).toBe(true);
    permissions.granted.delete(child + "/*");
    const checked: string[] = [];
    const results: boolean[] = [];
    await handleTabUpdatedCleanup(10, {status: "loading"}, sessionStore, async id => {
      checked.push(id);
      if (id === "document_gone") throw new Error("Departed document");
      const frame = id === top.documentId ? top : embedded;
      results.push(await sessionStore.hasReadyNetworkFrame(10, frame.frameId, frame.origin, id));
      await handleMonitoringMessage(ready, frame, deps);
    });
    expect(checked.sort()).toEqual(["document_child", "document_gone", "document_top"]);
    expect(results).toEqual([false, false]);
    expect(await sessionStore.hasReadyNetworkFrame(10, 0, parent, top.documentId)).toBe(true);
    expect(await sessionStore.hasReadyNetworkFrame(10, 2, child)).toBe(false);
    const challenge = vi.fn();
    await handleTabUpdatedCleanup(10, {status: "loading", url: child}, sessionStore, challenge);
    expect(challenge).not.toHaveBeenCalled();
    expect((await sessionStore.getState()).readyNetworkFrames).toHaveLength(0);
  });

  it("ignores a delayed stop for a different document during child startup", async () => {
    const { deps, sessionStore } = makeTestEnv({ grantedOrigins: [child + "/*"] });
    const fresh = sender(2, "document_new", child);
    const starting = handleMonitoringMessage(ready, fresh, deps);
    await handleMonitoringMessage(stop, sender(2, "document_old", child), deps);
    expect((await starting).ok).toBe(true);
    for (const invalid of [sender(-1, "document_bad", child), sender(2, "", child),
      sender(2, "bad", child), {...fresh, documentLifecycle: "prerender" as const}]) {
      expect((await handleMonitoringMessage(ready, invalid, deps)).ok).toBe(false);
    }
    expect(await sessionStore.hasReadyNetworkFrame(10, 2, child, "document_new")).toBe(true);
  });

  it("keeps sibling and top readiness across child replacement, stale reports and late stops", async () => {
    const { deps, sessionStore, sessionStorage, monitoringStore, now } = makeTestEnv({
      grantedOrigins: [parent + "/*", child + "/*"],
    });
    const top = sender(0, "document0");
    const old = sender(2, "child_old", child);
    const replacement = sender(2, "child_new", child);
    const sibling = sender(3, "document3");
    for (const frame of [top, old, sibling, replacement])
      expect((await handleMonitoringMessage(ready, frame, deps)).ok).toBe(true);
    const restarted = new ChromeSessionMonitoringStore(sessionStorage);
    expect(await restarted.hasReadyNetworkFrame(10, 2, child, "child_new")).toBe(true);
    expect((await handleMonitoringMessage(makeFieldBatch(), old, deps)).ok).toBe(false);
    expect(await networkMessage({ type: "PSS_PREFERENCES" }, old, deps)).toBe(false);
    expect((await handleMonitoringMessage(ready, { ...old, documentLifecycle: "cached" }, deps)).ok).toBe(false);
    await handleMonitoringMessage(stop, old, deps);
    await handleMonitoringMessage(stop, sibling, deps);
    expect(await sessionStore.hasReadyTab(10, parent)).toBe(true);
    expect(await sessionStore.hasReadyNetworkFrame(10, 3, parent)).toBe(false);
    expect((await handleMonitoringMessage(makeFieldBatch(), replacement, deps)).ok).toBe(true);
    expect((await monitoringStore.getState(now)).events[0]).toMatchObject({
      tabId: 10, frameId: 2, pageOrigin: child,
    });
    const sendMessage = vi.fn().mockResolvedValue(true);
    await handleMonitoringMessage({ type: "SET_ORIGIN_PAUSED", pageOrigin: child, paused: true },
      UI_SENDER, { ...deps, tabs: { ...deps.tabs, sendMessage } });
    expect(sendMessage).toHaveBeenCalledExactlyOnceWith(10, { type: "STOP_FIELD_MONITORING" }, "child_new");
    expect(await sessionStore.hasReadyNetworkFrame(10, 2, child)).toBe(false);
    expect(await sessionStore.hasReadyNetworkFrame(10, 0, parent, "document0")).toBe(true);
  });

  it("records the child origin and frame without persisting the document ID, then honors revocation", async () => {
    const { deps, permissions, sessionStore, monitoringStore } = makeTestEnv({grantedOrigins: [child + "/*"]});
    const frame = sender(4, "child_unique", child);
    expect((await handleMonitoringMessage(ready, frame, deps)).ok).toBe(true);
    expect(await sessionStore.hasReadyTab(10, parent)).toBe(false);
    vi.stubGlobal("chrome", { storage: { session: { get: vi.fn().mockResolvedValue({}) } } });
    try {
      const report = { type: "PSS_RECORD", attempt: {
        eventId: "page_attempt", timestamp: Date.now(), sequence: 1,
        requestApi: "fetch", method: "POST", destinationOrigin: parent,
        payloadType: "text", bodyByteLength: 10, inspectionStatus: "inspected_metadata",
        evidence: {category: "email", timing: "before", action: "observed",
          categories: ["email"], editIds: [null]},
      }};
      expect(await networkMessage(report, frame, deps)).toBe(true);
      const saved = await monitoringStore.getState();
      expect(saved.networkEvents[0]).toMatchObject({frameId: 4, pageOrigin: child, destinationOrigin: parent});
      expect(JSON.stringify(saved)).not.toContain("child_unique");
      permissions.granted.clear();
      await handleMonitoringMessage({ type: "SYNC_ORIGIN_PERMISSIONS" }, UI_SENDER, deps);
      expect(await sessionStore.hasReadyNetworkFrame(10, 4, child)).toBe(false);
      expect(await networkMessage(report, frame, deps)).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("WS2 PermissionsManager, SessionMonitoringStore, and Service Worker Lifecycle", () => {
  it("extracts strictly single HTTP/HTTPS origins and rejects wildcards and Chrome Web Store", () => {
    expect(isMonitorableOrigin("https://example.com")).toBe(true);
    expect(isMonitorableOrigin("https://chromewebstore.google.com")).toBe(
      false,
    );
    expect(isMonitorableOrigin("https://chrome.google.com")).toBe(false);

    expect(
      extractSingleOriginsFromPatterns([
        "<all_urls>",
        "http://*/*",
        "https://*/*",
        "https://*.example.com/*",
        "https://example.com/only-path/*",
          "https://path.example/folder/../*",
          "https://port.example:443/*",
          "https://query.example/?",
          "https://@empty-user.example/*",
          "https://chromewebstore.google.com./*",
        "https://example.com/*",
        "http://localhost:5173/*",
        "https://app.example:8443/*",
        "https://chromewebstore.google.com/*",
      ]),
    ).toEqual(["https://example.com"]);

    expect(checkPersistentOriginSupport("http://localhost:3000")).toEqual({
      supported: false,
      reason:
        "Persistent origin monitoring is unsupported for origins with non-default ports.",
    });
    expect(checkPersistentOriginSupport("https://app.example:8443")).toEqual({
      supported: false,
      reason:
        "Persistent origin monitoring is unsupported for origins with non-default ports.",
    });
  });

  it("rejects persistent monitoring for non-default ports without host-wide broadening while preserving temporary activeTab", async () => {
    const portTab = makeTab({
      id: 41,
      active: true,
      url: "http://localhost:3000/checkout",
    });
    const httpsPortTab = makeTab({
      id: 42,
      active: false,
      url: "https://app.example:8443/login",
    });
    const tabs = new Map<number, chrome.tabs.Tab>([
      [41, portTab],
      [42, httpsPortTab],
    ]);

    // Even if host-wide http://localhost/* or invalid :3000/* exists in Chrome,
    // http://localhost:3000 must NEVER get persistent authorization.
    const env = makeTestEnv({
      grantedOrigins: ["http://localhost/*", "https://app.example:8443/*"],
      tabs,
      activeWindowTabs: [portTab],
      hasMonitoringCapability: true,
    });

    await env.permissionsManager.syncAuthorizedOriginsFromChrome(env.now);
    const state = await env.monitoringStore.getState(env.now);
    expect(state.authorizedOrigins).toEqual(["http://localhost"]);

    expect(
      await env.permissionsManager.hasOriginPermission("http://localhost:3000"),
    ).toBe(false);
    expect(
      await env.permissionsManager.hasOriginPermission(
        "https://app.example:8443",
      ),
    ).toBe(false);
    await expect(
      env.permissionsManager.revokeOriginPermission("http://localhost:3000"),
    ).rejects.toThrow("non-default ports");

    // Events from http://localhost:3000 are rejected without activeTab
    const deniedPortEvent = await handleMonitoringMessage(
      makeFieldBatch("evt_port_denied", env.now),
      {
        id: "ext-id-1",
        tab: portTab,
        origin: "http://localhost:3000",
        frameId: 0,
      },
      env.deps,
    );
    expect(deniedPortEvent.ok).toBe(false);

    // Different port (default port vs 3000) cannot share temporary auth
    await env.sessionStore.addActiveTab(41, "http://localhost");
    const wrongPortEvent = await handleMonitoringMessage(
      makeFieldBatch("evt_port_mismatch", env.now),
      {
        id: "ext-id-1",
        tab: portTab,
        origin: "http://localhost:3000",
        frameId: 0,
      },
      env.deps,
    );
    expect(wrongPortEvent.ok).toBe(false);

    // Explicit temporary activeTab activation succeeds for http://localhost:3000
    const activated = await handleMonitoringMessage(
      { type: "ACTIVATE_TAB_MONITORING", tabId: 41 },
      UI_SENDER,
      env.deps,
    );
    expect(activated).toEqual({
      ok: true,
      kind: "TAB_ACTIVATED",
      tabId: 41,
      pageOrigin: "http://localhost:3000",
      siteAccessMode: "active_tab_temporary",
    });

    const allowedPortEvent = await handleMonitoringMessage(
      makeFieldBatch("evt_port_allowed", env.now),
      {
        id: "ext-id-1",
        tab: portTab,
        origin: "http://localhost:3000",
        frameId: 0,
      },
      env.deps,
    );
    expect(allowedPortEvent).toMatchObject({
      ok: true,
      kind: "EVENTS_RECORDED",
      recordedCount: 1,
    });
  });

  it("never reports monitoring as active in WS2 when hasMonitoringCapability is false", () => {
    expect(
      resolveSiteAccessAndStatus({
        isIncognito: false,
        currentOrigin: "https://example.com",
        globalEnabled: true,
        pausedOrigins: [],
        hasPersistentOriginPermission: true,
        hasTemporaryTabAccess: false,
        hasMonitoringCapability: false,
      }),
    ).toEqual({ siteAccessMode: "persistent_origin", status: "unavailable" });

    expect(
      resolveSiteAccessAndStatus({
        isIncognito: false,
        currentOrigin: "https://example.com",
        globalEnabled: true,
        pausedOrigins: [],
        hasPersistentOriginPermission: false,
        hasTemporaryTabAccess: true,
        hasMonitoringCapability: false,
      }),
    ).toEqual({
      siteAccessMode: "active_tab_temporary",
      status: "unavailable",
    });

    expect(
      resolveSiteAccessAndStatus({
        isIncognito: false,
        currentOrigin: "https://example.com",
        globalEnabled: true,
        pausedOrigins: [],
        hasPersistentOriginPermission: true,
        hasTemporaryTabAccess: false,
        hasMonitoringCapability: true,
      }),
    ).toEqual({ siteAccessMode: "persistent_origin", status: "active" });

    expect(
      resolveSiteAccessAndStatus({
        isIncognito: true,
        currentOrigin: "https://example.com",
        globalEnabled: true,
        pausedOrigins: [],
        hasPersistentOriginPermission: true,
        hasTemporaryTabAccess: true,
        hasMonitoringCapability: true,
      }),
    ).toEqual({ siteAccessMode: "none", status: "unavailable" });
  });

  it("separates extension UI senders from content-script senders and rejects forged origins/URLs", () => {
    expect(isExtensionUiSender(UI_SENDER, "ext-id-1")).toBe(true);
    expect(
      isExtensionUiSender(
        {
          id: "ext-id-1",
          tab: makeTab({ id: 10 }),
          url: "chrome-extension://ext-id-1/dashboard.html",
        },
        "ext-id-1",
      ),
    ).toBe(true);

    // Bare ID without extension URL/origin must be rejected
    expect(isExtensionUiSender({ id: "ext-id-1" }, "ext-id-1")).toBe(false);

    // Mismatched/external origins and substring URLs must be rejected
    expect(
      isExtensionUiSender(
        { id: "ext-id-1", origin: "https://evil.com" },
        "ext-id-1",
      ),
    ).toBe(false);
    expect(
      isExtensionUiSender(
        {
          id: "ext-id-1",
          url: "https://evil.com/chrome-extension://ext-id-1/",
        },
        "ext-id-1",
      ),
    ).toBe(false);
    expect(
      isExtensionUiSender(
        {
          id: "ext-id-1",
          tab: makeTab({ id: 10 }),
          url: "chrome-extension://ext-id-1/dashboard.html",
          origin: "https://evil.com",
        },
        "ext-id-1",
      ),
    ).toBe(false);

    expect(
      isExtensionUiSender(
        {
          id: "ext-id-1",
          tab: makeTab({ id: 10 }),
          origin: "https://example.com",
          url: "https://example.com/form",
        },
        "ext-id-1",
      ),
    ).toBe(false);

    expect(
      isExtensionUiSender(
        {
          id: "ext-id-1",
          tab: makeTab({ id: 10, incognito: true }),
          url: "chrome-extension://ext-id-1/dashboard.html",
        },
        "ext-id-1",
      ),
    ).toBe(false);
  });

  it("rejects control requests sent from web content scripts", async () => {
    const { deps } = makeTestEnv();
    const contentSender: chrome.runtime.MessageSender = {
      id: "ext-id-1",
      tab: makeTab({ id: 10 }),
      origin: "https://example.com",
      url: "https://example.com/form",
      frameId: 0,
    };

    for (const controlMsg of [
      { type: "CLEAR_MONITORING_HISTORY", scope: "all" },
      { type: "SET_GLOBAL_MONITORING", enabled: false },
      {
        type: "SET_ORIGIN_PAUSED",
        pageOrigin: "https://example.com",
        paused: true,
      },
      { type: "ACTIVATE_TAB_MONITORING", tabId: 10 },
      { type: "SYNC_ORIGIN_PERMISSIONS" },
      { type: "GET_MONITORING_STATE" },
    ]) {
      const response = await handleMonitoringMessage(
        controlMsg,
        contentSender,
        deps,
      );
      expect(response).toEqual({
        ok: false,
        errorCode: "INVALID_REQUEST",
        message: "Control requests are restricted to extension UI contexts.",
      });
    }
  });

  it("keeps temporary activeTab access bound to pageOrigin in session storage only", async () => {
    const { deps, monitoringStore, sessionStore } = makeTestEnv();

    const activateRes = await handleMonitoringMessage(
      { type: "ACTIVATE_TAB_MONITORING", tabId: 10 },
      UI_SENDER,
      deps,
    );
    expect(activateRes).toEqual({
      ok: true,
      kind: "TAB_ACTIVATED",
      tabId: 10,
      pageOrigin: "https://example.com",
      siteAccessMode: "active_tab_temporary",
    });

    expect(await sessionStore.hasActiveTab(10, "https://example.com")).toBe(
      true,
    );
    expect(await sessionStore.hasActiveTab(10, "https://other.example")).toBe(
      false,
    );
    const persisted = await monitoringStore.getState();
    expect(persisted.authorizedOrigins).toEqual([]);

    const stateRes = await handleMonitoringMessage(
      { type: "GET_MONITORING_STATE", tabId: 10 },
      UI_SENDER,
      deps,
    );
    expect(stateRes).toMatchObject({
      ok: true,
      kind: "MONITORING_STATE",
      summary: {
        status: "unavailable", // WS2 never reports active until WS3
        siteAccessMode: "active_tab_temporary",
        currentOrigin: "https://example.com",
        authorizedOrigins: [],
      },
    });
  });

  it("rejects ACTIVATE_TAB_MONITORING for inactive tabs and active-tab/window mismatches", async () => {
    const tabs = new Map<number, chrome.tabs.Tab>([
      [10, makeTab({ id: 10, active: false, url: "https://example.com/bg" })],
      [11, makeTab({ id: 11, active: true, url: "https://example.com/other" })],
      [12, makeTab({ id: 12, active: true, url: "https://example.com/fg" })],
    ]);

    const { deps, sessionStore } = makeTestEnv({
      tabs,
      activeWindowTabs: [tabs.get(12) as chrome.tabs.Tab],
    });

    const inactiveRes = await handleMonitoringMessage(
      { type: "ACTIVATE_TAB_MONITORING", tabId: 10 },
      UI_SENDER,
      deps,
    );
    expect(inactiveRes).toEqual({
      ok: false,
      errorCode: "INVALID_REQUEST",
      message: "Target tab is not active.",
    });
    expect(await sessionStore.hasActiveTab(10, "https://example.com")).toBe(
      false,
    );

    // Tab 11 is active in another window, not the last-focused window (which has tab 12 active)
    const windowMismatchRes = await handleMonitoringMessage(
      { type: "ACTIVATE_TAB_MONITORING", tabId: 11 },
      UI_SENDER,
      deps,
    );
    expect(windowMismatchRes).toEqual({
      ok: false,
      errorCode: "INVALID_REQUEST",
      message: "Target tab is not the active tab in the current window.",
    });
    expect(await sessionStore.hasActiveTab(11, "https://example.com")).toBe(
      false,
    );
  });

  it("rejects RECORD_FIELD_INTERACTIONS for unauthorized, paused, incognito, and restricted tabs", async () => {
    const tabs = new Map<number, chrome.tabs.Tab>([
      [10, makeTab({ id: 10, url: "https://example.com/form" })],
      [11, makeTab({ id: 11, incognito: true, url: "https://example.com/form" })],
      [12, makeTab({ id: 12, url: "https://chromewebstore.google.com/detail/x" })],
    ]);
    const { deps, monitoringStore, now } = makeTestEnv({ tabs });

    // Unauthorized tab 10
    const unauthRes = await handleMonitoringMessage(
      makeFieldBatch("evt_00000001"),
      {
        id: "ext-id-1",
        tab: tabs.get(10),
        origin: "https://example.com",
        frameId: 0,
      },
      deps,
    );
    expect(unauthRes).toEqual({
      ok: false,
      errorCode: "INVALID_REQUEST",
      message: "Monitoring is not authorized for this tab or origin.",
    });

    // Authorize tab 10 temporarily, verify recording succeeds
    await handleMonitoringMessage(
      { type: "ACTIVATE_TAB_MONITORING", tabId: 10 },
      UI_SENDER,
      deps,
    );
    const authRes = await handleMonitoringMessage(
      makeFieldBatch("evt_00000002"),
      {
        id: "ext-id-1",
        tab: tabs.get(10),
        origin: "https://example.com",
        frameId: 0,
      },
      deps,
    );
    expect(authRes).toEqual({
      ok: true,
      kind: "EVENTS_RECORDED",
      recordedCount: 1,
      deduplicatedCount: 0,
    });

    // Cross-origin iframe inside authorized tab 10 must NOT inherit temporary authorization
    const crossOriginIframeRes = await handleMonitoringMessage(
      makeFieldBatch("evt_00000002b"),
      {
        id: "ext-id-1",
        tab: tabs.get(10),
        origin: "https://ads.evil.example",
        frameId: 2,
      },
      deps,
    );
    expect(crossOriginIframeRes).toEqual({
      ok: false,
      errorCode: "INVALID_REQUEST",
      message: "Monitoring is not authorized for this tab or origin.",
    });

    // Pause origin -> reject
    await handleMonitoringMessage(
      {
        type: "SET_ORIGIN_PAUSED",
        pageOrigin: "https://example.com",
        paused: true,
      },
      UI_SENDER,
      deps,
    );
    const pausedRes = await handleMonitoringMessage(
      makeFieldBatch("evt_00000003"),
      {
        id: "ext-id-1",
        tab: tabs.get(10),
        origin: "https://example.com",
        frameId: 0,
      },
      deps,
    );
    expect(pausedRes).toEqual({
      ok: false,
      errorCode: "INVALID_REQUEST",
      message: "Monitoring is paused for this origin.",
    });

    // Unpause origin, then disable global monitoring -> reject
    await handleMonitoringMessage(
      {
        type: "SET_ORIGIN_PAUSED",
        pageOrigin: "https://example.com",
        paused: false,
      },
      UI_SENDER,
      deps,
    );
    await handleMonitoringMessage(
      { type: "SET_GLOBAL_MONITORING", enabled: false },
      UI_SENDER,
      deps,
    );
    const globalPausedRes = await handleMonitoringMessage(
      makeFieldBatch("evt_00000004"),
      {
        id: "ext-id-1",
        tab: tabs.get(10),
        origin: "https://example.com",
        frameId: 0,
      },
      deps,
    );
    expect(globalPausedRes).toEqual({
      ok: false,
      errorCode: "INVALID_REQUEST",
      message: "Monitoring is paused globally.",
    });

    // Incognito and restricted activation rejected
    const incogAct = await handleMonitoringMessage(
      { type: "ACTIVATE_TAB_MONITORING", tabId: 11 },
      UI_SENDER,
      deps,
    );
    expect(incogAct).toEqual({
      ok: false,
      errorCode: "INVALID_REQUEST",
      message: "Incognito monitoring is disabled.",
    });

    const webStoreAct = await handleMonitoringMessage(
      { type: "ACTIVATE_TAB_MONITORING", tabId: 12 },
      UI_SENDER,
      deps,
    );
    expect(webStoreAct).toEqual({
      ok: false,
      errorCode: "INVALID_REQUEST",
      message: "Active tab uses a restricted or unsupported URL.",
    });

    const persisted = await monitoringStore.getState(now);
    expect(persisted.events.map((e) => e.eventId)).toEqual(["evt_00000002"]);
  });

  it("reconciles permissions from chrome.permissions.getAll(), stops recording immediately upon revocation, and serializes concurrent sync/revocation", async () => {
    const { deps, permissions, permissionsManager, monitoringStore, now } =
      makeTestEnv({
        grantedOrigins: ["https://site-a.example/*", "https://*/*"],
      });

    const synced = await handleMonitoringMessage(
      { type: "SYNC_ORIGIN_PERMISSIONS" },
      UI_SENDER,
      deps,
    );
    expect(synced).toEqual({
      ok: true,
      kind: "PERMISSIONS_SYNCED",
      authorizedOrigins: ["https://site-a.example"],
    });

    // Recording succeeds while persistent permission is granted
    const allowedRes = await handleMonitoringMessage(
      makeFieldBatch("evt_perm_0001", now),
      {
        id: "ext-id-1",
        tab: makeTab({ id: 30, url: "https://site-a.example/form" }),
        origin: "https://site-a.example",
        frameId: 0,
      },
      deps,
    );
    expect(allowedRes).toEqual({
      ok: true,
      kind: "EVENTS_RECORDED",
      recordedCount: 1,
      deduplicatedCount: 0,
    });

    // Revoking persistent permission immediately blocks subsequent events
    const afterRevoke = await permissionsManager.revokeOriginPermission(
      "https://site-a.example",
      now,
    );
    expect(afterRevoke).toEqual([]);
    expect(permissions.granted.size).toBe(1);
    expect((await monitoringStore.getState(now)).authorizedOrigins).toEqual([]);

    const postRevokeRes = await handleMonitoringMessage(
      makeFieldBatch("evt_perm_0002", now),
      {
        id: "ext-id-1",
        tab: makeTab({ id: 30, url: "https://site-a.example/form" }),
        origin: "https://site-a.example",
        frameId: 0,
      },
      deps,
    );
    expect(postRevokeRes).toEqual({
      ok: false,
      errorCode: "INVALID_REQUEST",
      message: "Monitoring is not authorized for this tab or origin.",
    });

    // Concurrent sync + revocation: slow earlier getAll() must NOT overwrite newer revocation
    const local = createMemoryStorage();
    const store2 = new ChromeStorageMonitoringStore(local);
    let currentGranted = ["https://race.example/*"];
    let releaseFirstGetAll: (() => void) | undefined;
    let notifyFirstGetAllStarted: (() => void) | undefined;
    const firstGetAllStarted = new Promise<void>((resolve) => {
      notifyFirstGetAllStarted = resolve;
    });
    let firstCall = true;

    const racyPermissions: ChromePermissionsAdapter = {
      getAll: () => {
        if (firstCall) {
          firstCall = false;
          const snapshot = [...currentGranted];
          return new Promise((resolve) => {
            releaseFirstGetAll = () => {
              resolve({ origins: snapshot });
            };
            notifyFirstGetAllStarted?.();
          });
        }
        return Promise.resolve({ origins: [...currentGranted] });
      },
      contains: (query) =>
        Promise.resolve(
          (query.origins ?? []).every((o) => currentGranted.includes(o)),
        ),
      remove: (query) => {
        currentGranted = currentGranted.filter(
          (o) => !(query.origins ?? []).includes(o),
        );
        return Promise.resolve(true);
      },
    };

    const raceManager = new PermissionsManager(racyPermissions, store2);
    const p1 = raceManager.syncAuthorizedOriginsFromChrome(now);
    const p2 = raceManager.revokeOriginPermission("https://race.example", now);
    await firstGetAllStarted;
    releaseFirstGetAll?.();
    await Promise.all([p1, p2]);
    expect((await store2.getState(now)).authorizedOrigins).toEqual([]);

    // Failed operation does not permanently poison the PermissionsManager queue:
    // a subsequent valid sync on the SAME instance succeeds
    let failNextGetAll = true;
    let recoveryOrigins = ["https://recovered.example/*"];
    const recoveringManager = new PermissionsManager(
      {
        getAll: () => {
          if (failNextGetAll) {
            failNextGetAll = false;
            return Promise.reject(new Error("Transient permissions error"));
          }
          return Promise.resolve({ origins: [...recoveryOrigins] });
        },
        contains: (query) =>
          Promise.resolve(
            (query.origins ?? []).every((o) => recoveryOrigins.includes(o)),
          ),
        remove: (query) => {
          recoveryOrigins = recoveryOrigins.filter(
            (o) => !(query.origins ?? []).includes(o),
          );
          return Promise.resolve(true);
        },
      },
      store2,
    );
    await expect(
      recoveringManager.syncAuthorizedOriginsFromChrome(now),
    ).rejects.toThrow("Transient permissions error");
    await expect(
      recoveringManager.syncAuthorizedOriginsFromChrome(now),
    ).resolves.toEqual(["https://recovered.example"]);
    expect((await store2.getState(now)).authorizedOrigins).toEqual([
      "https://recovered.example",
    ]);
  });

  it("rejects navigation and revocation races against RECORD_FIELD_INTERACTIONS and keeps independent temporary tabs", async () => {
    const tabs = new Map<number, chrome.tabs.Tab>([
      [10, makeTab({ id: 10, active: true, url: "https://example.com/a" })],
      [20, makeTab({ id: 20, active: true, url: "https://other.example/b" })],
      [30, makeTab({ id: 30, active: true, url: "https://site-c.example/c" })],
    ]);
    let activeWindowTab = tabs.get(10) as chrome.tabs.Tab;
    const { deps, permissionsManager, monitoringStore, now } = makeTestEnv({
      grantedOrigins: ["https://site-c.example/*"],
      tabs,
    });
    // Override tabs.query dynamically so we can activate both tab 10 and tab 20 sequentially
    deps.tabs.query = () => Promise.resolve([activeWindowTab]);

    // Multiple temporary tab authorizations via ACTIVATE_TAB_MONITORING
    await handleMonitoringMessage(
      { type: "ACTIVATE_TAB_MONITORING", tabId: 10 },
      UI_SENDER,
      deps,
    );
    activeWindowTab = tabs.get(20) as chrome.tabs.Tab;
    await handleMonitoringMessage(
      { type: "ACTIVATE_TAB_MONITORING", tabId: 20 },
      UI_SENDER,
      deps,
    );

    // Removing tab 20 must NOT remove tab 10
    await handleTabRemovedCleanup(20, deps.sessionStore);
    expect(
      await deps.sessionStore.hasActiveTab(10, "https://example.com"),
    ).toBe(true);
    expect(
      await deps.sessionStore.hasActiveTab(20, "https://other.example"),
    ).toBe(false);

    // Navigation racing with RECORD_FIELD_INTERACTIONS:
    // tab 10 navigates to https://new-site.example while new-site event and old-site event race
    const navCleanup = handleTabUpdatedCleanup(
      10,
      { url: "https://new-site.example/page" },
      deps.sessionStore,
    );
    const newOriginEvent = handleMonitoringMessage(
      makeFieldBatch("evt_race_new", now),
      {
        id: "ext-id-1",
        tab: tabs.get(10),
        origin: "https://new-site.example",
        frameId: 0,
      },
      deps,
    );
    const oldOriginAfterNav = navCleanup.then(() =>
      handleMonitoringMessage(
        makeFieldBatch("evt_race_old", now),
        {
          id: "ext-id-1",
          tab: tabs.get(10),
          origin: "https://example.com",
          frameId: 0,
        },
        deps,
      ),
    );
    const [newRes, oldRes] = await Promise.all([
      newOriginEvent,
      oldOriginAfterNav,
    ]);
    expect(newRes).toEqual({
      ok: false,
      errorCode: "INVALID_REQUEST",
      message: "Monitoring is not authorized for this tab or origin.",
    });
    expect(oldRes).toEqual({
      ok: false,
      errorCode: "INVALID_REQUEST",
      message: "Monitoring is not authorized for this tab or origin.",
    });

    // Permission revocation racing with RECORD_FIELD_INTERACTIONS
    const revokePromise = permissionsManager.revokeOriginPermission(
      "https://site-c.example",
      now,
    );
    const recordDuringRevoke = handleMonitoringMessage(
      makeFieldBatch("evt_race_perm", now),
      {
        id: "ext-id-1",
        tab: tabs.get(30),
        origin: "https://site-c.example",
        frameId: 0,
      },
      deps,
    );
    const [, recRes] = await Promise.all([revokePromise, recordDuringRevoke]);
    expect(recRes).toEqual({
      ok: false,
      errorCode: "INVALID_REQUEST",
      message: "Monitoring is not authorized for this tab or origin.",
    });
    expect((await monitoringStore.getState(now)).authorizedOrigins).toEqual([]);
  });

  it("cleans up temporary activeTab entries on navigation and tab closure, treats closed tabs as unavailable, and recovers across SW restarts", async () => {
    const tabs = new Map<number, chrome.tabs.Tab>([
      [10, makeTab({ id: 10, url: "https://example.com/a" })],
      [20, makeTab({ id: 20, url: "https://other.example/b" })],
    ]);
    const env1 = makeTestEnv({
      grantedOrigins: ["https://other.example/*"],
      tabs,
    });

    await handleExtensionInstalled(env1.deps, env1.now);
    await env1.sessionStore.addActiveTab(10, "https://example.com");
    await env1.sessionStore.addActiveTab(20, "https://other.example");

    // Non-navigation updates do not clear temporary activeTab
    await handleTabUpdatedCleanup(10, { status: "complete" }, env1.sessionStore);
    expect(
      await env1.sessionStore.hasActiveTab(10, "https://example.com"),
    ).toBe(true);

    // Navigation clears temporary activeTab
    await handleTabUpdatedCleanup(10, { status: "loading" }, env1.sessionStore);
    expect(
      await env1.sessionStore.hasActiveTab(10, "https://example.com"),
    ).toBe(false);
    expect(
      await env1.sessionStore.hasActiveTab(20, "https://other.example"),
    ).toBe(true);

    // Closed/missing tab summary must report unavailable and no temporary authorization
    // even if sessionStore still holds a stale entry for tabId 999
    await env1.sessionStore.addActiveTab(999, "https://stale.example");
    const closedTabSummary = await handleMonitoringMessage(
      {
        type: "GET_MONITORING_STATE",
        tabId: 999,
        pageOrigin: "https://stale.example",
      },
      UI_SENDER,
      env1.deps,
    );
    expect(closedTabSummary).toMatchObject({
      ok: true,
      kind: "MONITORING_STATE",
      summary: {
        status: "unavailable",
        siteAccessMode: "none",
        currentOrigin: null,
      },
    });
    await handleTabRemovedCleanup(999, env1.sessionStore);

    // Tab close clears remaining temporary activeTab
    await handleTabRemovedCleanup(20, env1.sessionStore);
    expect(
      await env1.sessionStore.hasActiveTab(20, "https://other.example"),
    ).toBe(false);

    // Same-origin SPA URL changes (pushState / hash) without loading preserve readyTabs & activeTabs
    await env1.sessionStore.addActiveTab(20, "https://other.example");
    await env1.sessionStore.addReadyTab(20, "https://other.example");
    await handleTabUpdatedCleanup(
      20,
      { url: "https://other.example/step-2#section" },
      env1.sessionStore,
    );
    expect(
      await env1.sessionStore.hasReadyTab(20, "https://other.example"),
    ).toBe(true);
    expect(
      await env1.sessionStore.hasActiveTab(20, "https://other.example"),
    ).toBe(true);

    // Cross-origin URL change clears both readyTabs and activeTabs
    await handleTabUpdatedCleanup(
      20,
      { url: "https://third.example/login" },
      env1.sessionStore,
    );
    expect(
      await env1.sessionStore.hasReadyTab(20, "https://other.example"),
    ).toBe(false);
    expect(
      await env1.sessionStore.hasActiveTab(20, "https://other.example"),
    ).toBe(false);

    // Simulate service worker cold restart using the same underlying storage maps
    const env2Store = new ChromeStorageMonitoringStore(env1.localStorage);
    const env2Session = new ChromeSessionMonitoringStore(env1.sessionStorage);
    const recoveredState = await env2Store.getState(env1.now);
    const recoveredSession = await env2Session.getState();

    expect(recoveredState.authorizedOrigins).toEqual(["https://other.example"]);
    expect(recoveredSession.activeTabs).toEqual([]);

    // Corrupted session storage recovery
    env1.sessionStorage.rawData.set(SESSION_STORAGE_KEY, {
      activeTabs: [{ tabId: -5, pageOrigin: "https://bad.example/path" }],
      extra: true,
    });
    const cleanSession = await env2Session.getState();
    expect(cleanSession).toEqual({
      activeTabs: [],
      readyTabs: [],
      readyNetworkFrames: [],
    });
    expect(env1.sessionStorage.rawData.get(SESSION_STORAGE_KEY)).toEqual({
      activeTabs: [],
      readyTabs: [],
      readyNetworkFrames: [],
    });

    // Legacy WS2 and M1 session storage migration add empty readyNetworkFrames cleanly
    env1.sessionStorage.rawData.set(SESSION_STORAGE_KEY, {
      activeTabs: [{ tabId: 22, pageOrigin: "https://legacy.example" }],
    });
    const migratedSession = await env2Session.getState();
    expect(migratedSession).toEqual({
      activeTabs: [{ tabId: 22, pageOrigin: "https://legacy.example" }],
      readyTabs: [],
      readyNetworkFrames: [],
    });

    env1.sessionStorage.rawData.set(SESSION_STORAGE_KEY, {
      activeTabs: [],
      readyTabs: [{ tabId: 23, pageOrigin: "https://m1.example" }],
    });
    const migratedM1Session = await env2Session.getState();
    expect(migratedM1Session).toEqual({
      activeTabs: [],
      readyTabs: [{ tabId: 23, pageOrigin: "https://m1.example" }],
      readyNetworkFrames: [],
    });
  });

  it("enforces strict per-frame readyNetworkFrames isolation across activeTab, persistent subframes, and cleanup", async () => {
    const sessionStore = new ChromeSessionMonitoringStore(createMemoryStorage());

    // Frame 0 ready on activeTab does NOT establish readiness for frame 1,
    // and activeTab temporary auth cannot authorize subframe frameId > 0.
    await sessionStore.addActiveTab(30, "https://parent.example");
    const frame0Ready = await sessionStore.addReadyNetworkFrameIfAuthorized({
      tabId: 30,
      frameId: 0,
      pageOrigin: "https://parent.example",
      hasPersistentAuth: false,
    });
    expect(frame0Ready.added).toBe(true);
    expect(
      await sessionStore.hasReadyNetworkFrame(30, 0, "https://parent.example"),
    ).toBe(true);
    expect(
      await sessionStore.hasReadyNetworkFrame(30, 1, "https://parent.example"),
    ).toBe(false);

    const subframeTempDenied =
      await sessionStore.addReadyNetworkFrameIfAuthorized({
        tabId: 30,
        frameId: 1,
        pageOrigin: "https://parent.example",
        hasPersistentAuth: false,
      });
    expect(subframeTempDenied.added).toBe(false);
    expect(
      await sessionStore.hasReadyNetworkFrame(30, 1, "https://parent.example"),
    ).toBe(false);

    // Persistent authorization on subframe's own origin authorizes only that exact (tabId, frameId, origin)
    const subframePersistentOk =
      await sessionStore.addReadyNetworkFrameIfAuthorized({
        tabId: 30,
        frameId: 1,
        pageOrigin: "https://embed.example",
        hasPersistentAuth: true,
      });
    expect(subframePersistentOk.added).toBe(true);
    expect(
      await sessionStore.hasReadyNetworkFrame(30, 1, "https://embed.example"),
    ).toBe(true);
    expect(
      await sessionStore.hasReadyNetworkFrame(30, 2, "https://embed.example"),
    ).toBe(false);

    // Removing one frame does not clear other frames
    await sessionStore.removeReadyNetworkFrame(30, 1, "https://embed.example");
    expect(
      await sessionStore.hasReadyNetworkFrame(30, 1, "https://embed.example"),
    ).toBe(false);
    expect(
      await sessionStore.hasReadyNetworkFrame(30, 0, "https://parent.example"),
    ).toBe(true);

    // Origin-scoped cleanup preserves unrelated origins and bumps epoch against stale race
    await sessionStore.addReadyNetworkFrameIfAuthorized({
      tabId: 30,
      frameId: 2,
      pageOrigin: "https://embed.example",
      hasPersistentAuth: true,
    });
    const epochBeforeCleanup = sessionStore.getTabCleanupEpoch(30);
    await sessionStore.removeReadyNetworkFramesForOrigin("https://embed.example");
    expect(
      await sessionStore.hasReadyNetworkFrame(30, 2, "https://embed.example"),
    ).toBe(false);
    expect(
      await sessionStore.hasReadyNetworkFrame(30, 0, "https://parent.example"),
    ).toBe(true);

    const staleRace = await sessionStore.addReadyNetworkFrameIfAuthorized({
      tabId: 30,
      frameId: 2,
      pageOrigin: "https://embed.example",
      hasPersistentAuth: true,
      expectedCleanupEpoch: epochBeforeCleanup,
    });
    expect(staleRace.added).toBe(false);

    // Same-origin SPA URL update preserves readyNetworkFrames; cross-origin top navigation clears them
    await sessionStore.reconcileUrlOrigin(30, "https://parent.example");
    expect(
      await sessionStore.hasReadyNetworkFrame(30, 0, "https://parent.example"),
    ).toBe(true);

    await sessionStore.reconcileUrlOrigin(30, "https://new-top.example");
    expect(
      await sessionStore.hasReadyNetworkFrame(30, 0, "https://parent.example"),
    ).toBe(false);
  });

  it("blocks stale in-flight subframe readiness on origin revocation, bounds epoch maps, and cleans orphan subframes on reconcileUrlOrigin", async () => {
    const sessionStore = new ChromeSessionMonitoringStore(createMemoryStorage());

    // 1. Deterministic race: begin persistent subframe readiness, pause async permissions.contains,
    // revoke via removeReadyNetworkFramesForOrigin BEFORE readyNetworkFrames has any entry,
    // resolve permissions.contains with true, and verify stale readiness is NOT added.
    let resolveContains: ((granted: boolean) => void) | undefined;
    const delayedContains = (): Promise<boolean> =>
      new Promise<boolean>((resolve) => {
        resolveContains = resolve;
      });

    const tabEpochBefore = sessionStore.getTabCleanupEpoch(40);
    const originEpochBefore =
      sessionStore.getOriginCleanupEpoch("https://embed.example");

    const inFlightHandshake = (async () => {
      const hasPersistentAuth = await delayedContains();
      const tabEpochAfterAwait = sessionStore.getTabCleanupEpoch(40);
      const originEpochAfterAwait =
        sessionStore.getOriginCleanupEpoch("https://embed.example");
      if (
        tabEpochAfterAwait !== tabEpochBefore ||
        originEpochAfterAwait !== originEpochBefore
      ) {
        return { added: false };
      }
      return sessionStore.addReadyNetworkFrameIfAuthorized({
        tabId: 40,
        frameId: 1,
        pageOrigin: "https://embed.example",
        hasPersistentAuth,
        expectedCleanupEpoch: tabEpochBefore,
        expectedOriginCleanupEpoch: originEpochBefore,
      });
    })();

    await vi.waitFor(() => {
      expect(resolveContains).toBeDefined();
    });

    // Revocation fires while readyNetworkFrames is still empty
    await sessionStore.removeReadyNetworkFramesForOrigin("https://embed.example");
    expect(sessionStore.getOriginCleanupEpoch("https://embed.example")).toBeGreaterThan(
      originEpochBefore,
    );

    // Pre-revocation permission check resolves true, yet readiness MUST NOT be written
    resolveContains?.(true);
    const handshakeOutcome = await inFlightHandshake;
    expect(handshakeOutcome.added).toBe(false);
    expect(
      await sessionStore.hasReadyNetworkFrame(40, 1, "https://embed.example"),
    ).toBe(false);

    // Direct store-level check even when caller bypasses pre-enqueue epoch comparison
    const directStoreRace = await sessionStore.addReadyNetworkFrameIfAuthorized({
      tabId: 40,
      frameId: 1,
      pageOrigin: "https://embed.example",
      hasPersistentAuth: true,
      expectedCleanupEpoch: tabEpochBefore,
      expectedOriginCleanupEpoch: originEpochBefore,
    });
    expect(directStoreRace.added).toBe(false);

    // 2. clear() also invalidates prior captured origin epochs
    const validOriginEpoch = sessionStore.getOriginCleanupEpoch("https://fresh.example");
    await sessionStore.clear();
    const afterClearAttempt = await sessionStore.addReadyNetworkFrameIfAuthorized({
      tabId: 41,
      frameId: 1,
      pageOrigin: "https://fresh.example",
      hasPersistentAuth: true,
      expectedOriginCleanupEpoch: validOriginEpoch,
    });
    expect(afterClearAttempt.added).toBe(false);

    // 3. Bounded epoch map growth: revoking > MAX_CLEANUP_EPOCH_ENTRIES keeps map <= cap
    // while baseline floor still rejects stale pre-eviction origin epochs.
    const evictedOrigin = "https://evicted-first.example";
    const evictedPreEpoch = sessionStore.getOriginCleanupEpoch(evictedOrigin);
    await sessionStore.removeReadyNetworkFramesForOrigin(evictedOrigin);

    for (let i = 0; i < MAX_CLEANUP_EPOCH_ENTRIES + 50; i += 1) {
      await sessionStore.removeReadyNetworkFramesForOrigin(
        `https://churn-${String(i)}.example`,
      );
      await sessionStore.removeTab(100 + i);
    }

    const sizes = sessionStore.getEpochMapSizesForTesting();
    expect(sizes.originMapSize).toBeLessThanOrEqual(MAX_CLEANUP_EPOCH_ENTRIES);
    expect(sizes.tabMapSize).toBeLessThanOrEqual(MAX_CLEANUP_EPOCH_ENTRIES);

    const afterEvictionStaleAttempt =
      await sessionStore.addReadyNetworkFrameIfAuthorized({
        tabId: 999,
        frameId: 1,
        pageOrigin: evictedOrigin,
        hasPersistentAuth: true,
        expectedOriginCleanupEpoch: evictedPreEpoch,
      });
    expect(afterEvictionStaleAttempt.added).toBe(false);

    // 4. reconcileUrlOrigin clears stale subframe readiness even when no top-frame activeTabs/readyTabs exists,
    // while preserving unrelated tabs and origins.
    await sessionStore.addReadyNetworkFrameIfAuthorized({
      tabId: 50,
      frameId: 1,
      pageOrigin: "https://orphan-sub.example",
      hasPersistentAuth: true,
    });
    await sessionStore.addReadyNetworkFrameIfAuthorized({
      tabId: 51,
      frameId: 1,
      pageOrigin: "https://other-tab-sub.example",
      hasPersistentAuth: true,
    });

    await sessionStore.reconcileUrlOrigin(50, "https://new-top-site.example");
    expect(
      await sessionStore.hasReadyNetworkFrame(50, 1, "https://orphan-sub.example"),
    ).toBe(false);
    expect(
      await sessionStore.hasReadyNetworkFrame(
        51,
        1,
        "https://other-tab-sub.example",
      ),
    ).toBe(true);
  });

  it("advances global epoch strictly past all prior tab/origin epochs on clear() to block pre-clear races", async () => {
    const sessionStore = new ChromeSessionMonitoringStore(createMemoryStorage());

    // 1. Single bump -> capture -> clear() -> verify no 1===1 collision for addReadyNetworkFrameIfAuthorized
    await sessionStore.removeReadyNetworkFramesForOrigin("https://race-clear.example");
    const preClearTabEpoch = sessionStore.getTabCleanupEpoch(60);
    const preClearOriginEpoch = sessionStore.getOriginCleanupEpoch(
      "https://race-clear.example",
    );
    expect(preClearOriginEpoch).toBe(1);

    let resolveFrameCheck: ((granted: boolean) => void) | undefined;
    const pendingFrameHandshake = (async () => {
      const granted = await new Promise<boolean>((resolve) => {
        resolveFrameCheck = resolve;
      });
      return sessionStore.addReadyNetworkFrameIfAuthorized({
        tabId: 60,
        frameId: 1,
        pageOrigin: "https://race-clear.example",
        hasPersistentAuth: granted,
        expectedCleanupEpoch: preClearTabEpoch,
        expectedOriginCleanupEpoch: preClearOriginEpoch,
      });
    })();

    await vi.waitFor(() => {
      expect(resolveFrameCheck).toBeDefined();
    });

    await sessionStore.clear();
    expect(
      sessionStore.getOriginCleanupEpoch("https://race-clear.example"),
    ).toBeGreaterThan(preClearOriginEpoch);

    resolveFrameCheck?.(true);
    const frameResult = await pendingFrameHandshake;
    expect(frameResult.added).toBe(false);
    expect(
      await sessionStore.hasReadyNetworkFrame(60, 1, "https://race-clear.example"),
    ).toBe(false);

    // 2. Equivalent single & multiple prior bumps -> clear() race for addReadyTabIfAuthorized
    await sessionStore.removeReadyTab(61);
    await sessionStore.removeReadyTab(61);
    await sessionStore.removeReadyTab(61);
    const preClearTabReadyEpoch = sessionStore.getTabCleanupEpoch(61);

    let resolveTabCheck: ((granted: boolean) => void) | undefined;
    const pendingTabHandshake = (async () => {
      const granted = await new Promise<boolean>((resolve) => {
        resolveTabCheck = resolve;
      });
      return sessionStore.addReadyTabIfAuthorized({
        tabId: 61,
        pageOrigin: "https://tab-clear.example",
        hasPersistentAuth: granted,
        expectedCleanupEpoch: preClearTabReadyEpoch,
      });
    })();

    await vi.waitFor(() => {
      expect(resolveTabCheck).toBeDefined();
    });

    await sessionStore.clear();
    expect(sessionStore.getTabCleanupEpoch(61)).toBeGreaterThan(
      preClearTabReadyEpoch,
    );

    resolveTabCheck?.(true);
    const tabResult = await pendingTabHandshake;
    expect(tabResult.added).toBe(false);
    expect(
      await sessionStore.hasReadyTab(61, "https://tab-clear.example"),
    ).toBe(false);

    // 3. Both tabEpochBaseline and originEpochBaseline advanced via > MAX_CLEANUP_EPOCH_ENTRIES churn,
    // followed by multiple consecutive clear() calls
    for (let i = 0; i < MAX_CLEANUP_EPOCH_ENTRIES + 20; i += 1) {
      await sessionStore.removeTab(200 + i);
      await sessionStore.removeReadyNetworkFramesForOrigin(
        `https://base-${String(i)}.example`,
      );
    }
    await sessionStore.removeTab(70);
    await sessionStore.removeTab(70);
    await sessionStore.removeReadyNetworkFramesForOrigin("https://advanced.example");
    await sessionStore.removeReadyNetworkFramesForOrigin("https://advanced.example");

    const advancedTabEpoch = sessionStore.getTabCleanupEpoch(70);
    const advancedOriginEpoch = sessionStore.getOriginCleanupEpoch(
      "https://advanced.example",
    );

    await sessionStore.clear();
    await sessionStore.clear();

    expect(sessionStore.getTabCleanupEpoch(70)).toBeGreaterThan(advancedTabEpoch);
    expect(
      sessionStore.getOriginCleanupEpoch("https://advanced.example"),
    ).toBeGreaterThan(advancedOriginEpoch);

    const staleAdvancedTab = await sessionStore.addReadyTabIfAuthorized({
      tabId: 70,
      pageOrigin: "https://advanced.example",
      hasPersistentAuth: true,
      expectedCleanupEpoch: advancedTabEpoch,
    });
    expect(staleAdvancedTab.added).toBe(false);

    const staleAdvancedFrame =
      await sessionStore.addReadyNetworkFrameIfAuthorized({
        tabId: 70,
        frameId: 1,
        pageOrigin: "https://advanced.example",
        hasPersistentAuth: true,
        expectedCleanupEpoch: advancedTabEpoch,
        expectedOriginCleanupEpoch: advancedOriginEpoch,
      });
    expect(staleAdvancedFrame.added).toBe(false);

    // 4. Normal post-clear authorization and readiness registration still work cleanly
    const freshTabEpoch = sessionStore.getTabCleanupEpoch(70);
    const freshOriginEpoch = sessionStore.getOriginCleanupEpoch(
      "https://post-clear.example",
    );
    await sessionStore.addActiveTab(70, "https://post-clear.example");

    const freshTabReady = await sessionStore.addReadyTabIfAuthorized({
      tabId: 70,
      pageOrigin: "https://post-clear.example",
      hasPersistentAuth: false,
      expectedCleanupEpoch: freshTabEpoch,
    });
    expect(freshTabReady.added).toBe(true);
    expect(
      await sessionStore.hasReadyTab(70, "https://post-clear.example"),
    ).toBe(true);

    const freshFrameReady =
      await sessionStore.addReadyNetworkFrameIfAuthorized({
        tabId: 70,
        frameId: 1,
        pageOrigin: "https://post-clear.example",
        hasPersistentAuth: true,
        expectedCleanupEpoch: freshTabEpoch,
        expectedOriginCleanupEpoch: freshOriginEpoch,
      });
    expect(freshFrameReady.added).toBe(true);
    expect(
      await sessionStore.hasReadyNetworkFrame(
        70,
        1,
        "https://post-clear.example",
      ),
    ).toBe(true);
  });
});
