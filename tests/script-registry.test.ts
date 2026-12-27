import { describe, expect, it, vi } from "vitest";
import {
  PermissionsManager,
  type ChromePermissionsAdapter,
} from "../extension/src/background/permissions.js";
import {
  CONTENT_FIELD_MONITOR_FILE,
  CONTENT_FIELD_MONITOR_SCRIPT_ID,
  getChromeScriptingAdapter,
  ScriptRegistry,
  type ChromeScriptingAdapter,
} from "../extension/src/background/script-registry.js";
import {
  handleMonitoringMessage,
  handleTabRemovedCleanup,
  handleTabUpdatedCleanup,
} from "../extension/src/background/service-worker.js";
import {
  ChromeStorageMonitoringStore,
  type StorageAreaAdapter,
} from "../extension/src/storage/monitoring-store.js";
import { ChromeSessionMonitoringStore } from "../extension/src/storage/session-store.js";

it("keeps one-shot injection available without claiming dynamic script support", async () => {
  try {
    vi.stubGlobal("chrome", { scripting: {} });
    expect(getChromeScriptingAdapter()).toBeUndefined();
    vi.stubGlobal("chrome", { scripting: { executeScript: () => Promise.resolve([{frameId: 0}]) } });
    const adapter = getChromeScriptingAdapter();
    if (!adapter) throw new Error("Expected scripting adapter");
    const registry = new ScriptRegistry(adapter);
    expect(await registry.injectActiveTabMonitor(9)).toBe(true);
    await registry.syncPersistentOrigins([]);
    expect(await registry.isOriginRegistered("https://example.com")).toBe(false);
    await expect(registry.syncPersistentOrigins(["https://example.com"])).rejects.toThrow("unavailable");
  } finally {
    vi.unstubAllGlobals();
  }
});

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

function makeFakeTab(overrides: Partial<chrome.tabs.Tab> = {}): chrome.tabs.Tab {
  return {
    id: 10,
    index: 0,
    windowId: 1,
    highlighted: false,
    active: true,
    pinned: false,
    incognito: false,
    discarded: false,
    autoDiscardable: true,
    frozen: false,
    groupId: -1,
    url: "https://example.com/form",
    ...overrides,
  } as chrome.tabs.Tab;
}

describe("WS3 ScriptRegistry, per-tab readiness, and authoritative revocation", () => {
  it("injects top frame only for activeTab and registers/updates/unregisters persistent scripts", async () => {
    let registered: chrome.scripting.RegisteredContentScript[] = [];
    const executeScript = vi.fn(
      () =>
        Promise.resolve([
          { frameId: 0, result: true },
        ]) as Promise<chrome.scripting.InjectionResult<unknown>[]>,
    );
    const registerContentScripts = vi.fn(
      (scripts: chrome.scripting.RegisteredContentScript[]) => {
        registered = [...scripts];
        return Promise.resolve();
      },
    );
    const updateContentScripts = vi.fn(
      (scripts: chrome.scripting.RegisteredContentScript[]) => {
        registered = [...scripts];
        return Promise.resolve();
      },
    );
    const unregisterContentScripts = vi.fn(() => {
      registered = [];
      return Promise.resolve();
    });
    const getRegisteredContentScripts = vi.fn(() =>
      Promise.resolve([...registered]),
    );

    const scripting: ChromeScriptingAdapter = {
      executeScript,
      registerContentScripts,
      updateContentScripts,
      unregisterContentScripts,
      getRegisteredContentScripts,
    };
    const registry = new ScriptRegistry(scripting);

    // Invalid or failed injection never returns true
    expect(await registry.injectActiveTabMonitor(-1)).toBe(false);
    executeScript.mockResolvedValueOnce([]);
    expect(await registry.injectActiveTabMonitor(10)).toBe(false);
    executeScript.mockRejectedValueOnce(new Error("Restricted frame"));
    expect(await registry.injectActiveTabMonitor(10)).toBe(false);

    // Successful activeTab injection targets frameIds: [0] with standalone bundle
    expect(await registry.injectActiveTabMonitor(10)).toBe(true);
    expect(executeScript).toHaveBeenLastCalledWith({
      target: { tabId: 10, frameIds: [0] },
      files: [CONTENT_FIELD_MONITOR_FILE],
    });

    // Default-port persistent origin is registered while non-default port & restricted origins are excluded
    await registry.syncPersistentOrigins([
      "https://app.example",
      "https://app.example:8443",
      "http://localhost:3000",
      "chrome://settings",
    ]);
    expect(registerContentScripts).toHaveBeenCalledTimes(1);
    expect(registered).toHaveLength(1);
    expect(registered[0]).toMatchObject({
      id: CONTENT_FIELD_MONITOR_SCRIPT_ID,
      js: [CONTENT_FIELD_MONITOR_FILE],
      matches: ["https://app.example/*"],
      runAt: "document_idle",
      world: "ISOLATED",
      allFrames: true,
    });
    expect(await registry.isOriginRegistered("https://app.example")).toBe(true);
    expect(await registry.isOriginRegistered("https://app.example:8443")).toBe(
      false,
    );
    expect(await registry.isOriginRegistered("http://localhost:3000")).toBe(
      false,
    );
    expect(await registry.isOriginRegistered("https://other.example")).toBe(
      false,
    );

    // Update persistent origins
    await registry.syncPersistentOrigins([
      "https://app.example",
      "https://second.example",
    ]);
    expect(updateContentScripts).toHaveBeenCalledTimes(1);
    expect(registered[0]?.matches).toEqual([
      "https://app.example/*",
      "https://second.example/*",
    ]);

    // Unregister when empty
    await registry.syncPersistentOrigins([]);
    expect(unregisterContentScripts).toHaveBeenCalledWith({
      ids: [CONTENT_FIELD_MONITOR_SCRIPT_ID],
    });
    expect(await registry.isOriginRegistered("https://app.example")).toBe(
      false,
    );
  });

  it("gates active status on actual script registration/injection & tab readiness, and rejects unauthorized handshakes and revoked events", async () => {
    const localStorage = createMemoryStorage();
    const sessionStorage = createMemoryStorage();
    const monitoringStore = new ChromeStorageMonitoringStore(localStorage);
    const sessionStore = new ChromeSessionMonitoringStore(sessionStorage);

    let grantedOrigins: string[] = [];
    const permissionsAdapter: ChromePermissionsAdapter = {
      getAll: () => Promise.resolve({ origins: [...grantedOrigins] }),
      contains: (query) => {
        const patterns = query.origins ?? [];
        return Promise.resolve(
          patterns.length > 0 &&
            patterns.every((pattern) => grantedOrigins.includes(pattern)),
        );
      },
      remove: (query) => {
        const patterns = query.origins ?? [];
        grantedOrigins = grantedOrigins.filter(
          (pattern) => !patterns.includes(pattern),
        );
        return Promise.resolve(true);
      },
    };

    let registered: chrome.scripting.RegisteredContentScript[] = [];
    let failNextRegister = false;
    const executeScript = vi.fn(
      () =>
        Promise.resolve([
          { frameId: 0, result: true },
        ]) as Promise<chrome.scripting.InjectionResult<unknown>[]>,
    );
    const scripting: ChromeScriptingAdapter = {
      executeScript,
      registerContentScripts: (scripts) => {
        if (failNextRegister) {
          failNextRegister = false;
          return Promise.reject(new Error("Registration failed"));
        }
        registered = [...scripts];
        return Promise.resolve();
      },
      updateContentScripts: (scripts) => {
        registered = [...scripts];
        return Promise.resolve();
      },
      unregisterContentScripts: () => {
        registered = [];
        return Promise.resolve();
      },
      getRegisteredContentScripts: () => Promise.resolve([...registered]),
    };

    const scriptRegistry = new ScriptRegistry(scripting);
    const permissionsManager = new PermissionsManager(
      permissionsAdapter,
      monitoringStore,
      scriptRegistry,
    );

    const tabsMap = new Map<number, chrome.tabs.Tab>([
      [10, makeFakeTab({ id: 10, url: "https://example.com/checkout" })],
      [11, makeFakeTab({ id: 11, url: "https://persistent.example/profile", active: false })],
    ]);
    const sendMessageMock = vi.fn(() => Promise.resolve());

    const deps = {
      runtimeId: "ext-id-1",
      monitoringStore,
      sessionStore,
      permissionsManager,
      scriptRegistry,
      hasMonitoringCapability: true,
      now: () => 1_700_000_000_000,
      tabs: {
        get: (tabId: number) => {
          const tab = tabsMap.get(tabId);
          return tab ? Promise.resolve(tab) : Promise.reject(new Error("Missing tab"));
        },
        query: () =>
          Promise.resolve([...tabsMap.values()].filter((t) => t.active)),
        sendMessage: sendMessageMock,
      },
    };

    const uiSender: chrome.runtime.MessageSender = {
      id: "ext-id-1",
      url: "chrome-extension://ext-id-1/popup.html",
      origin: "chrome-extension://ext-id-1",
    };

    // 1. activeTab injection failure prevents authorization and active status
    executeScript.mockRejectedValueOnce(new Error("Cannot access page"));
    const failedActivate = await handleMonitoringMessage(
      { type: "ACTIVATE_TAB_MONITORING", tabId: 10 },
      uiSender,
      deps,
    );
    expect(failedActivate.ok).toBe(false);
    expect(await sessionStore.hasActiveTab(10, "https://example.com")).toBe(
      false,
    );
    expect(await sessionStore.hasReadyTab(10, "https://example.com")).toBe(
      false,
    );

    // 2. Unauthorized FIELD_MONITOR_READY from tab 10 is rejected
    const contentSender10: chrome.runtime.MessageSender = {
      id: "ext-id-1",
      tab: tabsMap.get(10),
      origin: "https://example.com",
      frameId: 0,
    };
    const unauthorizedReady = await handleMonitoringMessage(
      { type: "FIELD_MONITOR_READY" },
      contentSender10,
      deps,
    );
    expect(unauthorizedReady.ok).toBe(false);

    // 3. Successful activeTab injection requires FIELD_MONITOR_READY handshake before reporting active.
    // Even if executeScript completes without firing FIELD_MONITOR_READY yet, status remains unavailable.
    const activateWithoutHandshake = await handleMonitoringMessage(
      { type: "ACTIVATE_TAB_MONITORING", tabId: 10 },
      uiSender,
      deps,
    );
    expect(activateWithoutHandshake).toMatchObject({
      ok: true,
      kind: "TAB_ACTIVATED",
      tabId: 10,
      pageOrigin: "https://example.com",
    });
    expect(await sessionStore.hasReadyTab(10, "https://example.com")).toBe(
      false,
    );
    expect(
      await handleMonitoringMessage(
        { type: "GET_MONITORING_STATE", tabId: 10 },
        uiSender,
        deps,
      ),
    ).toMatchObject({
      ok: true,
      kind: "MONITORING_STATE",
      summary: {
        status: "unavailable",
        siteAccessMode: "active_tab_temporary",
      },
    });

    // When executeScript sends FIELD_MONITOR_READY synchronously before its promise resolves,
    // pre-authorized activeTabs allows the handshake immediately and establishes status: "active".
    executeScript.mockImplementationOnce(async () => {
      const handshakeRes = await handleMonitoringMessage(
        { type: "FIELD_MONITOR_READY" },
        contentSender10,
        deps,
      );
      expect(handshakeRes).toEqual({
        ok: true,
        kind: "MONITOR_READY_RECORDED",
      });
      return [{ documentId: "doc-1", frameId: 0, result: true }];
    });
    await handleMonitoringMessage(
      { type: "ACTIVATE_TAB_MONITORING", tabId: 10 },
      uiSender,
      deps,
    );

    const activeTabState = await handleMonitoringMessage(
      { type: "GET_MONITORING_STATE", tabId: 10 },
      uiSender,
      deps,
    );
    expect(activeTabState).toMatchObject({
      ok: true,
      kind: "MONITORING_STATE",
      summary: { status: "active", siteAccessMode: "active_tab_temporary" },
    });

    // 4. Persistent origin with failed script registration stays "unavailable"
    grantedOrigins = ["https://persistent.example/*"];
    failNextRegister = true;
    await expect(
      permissionsManager.syncAuthorizedOriginsFromChrome(deps.now()),
    ).rejects.toThrow("Registration failed");

    const regFailedState = await handleMonitoringMessage(
      { type: "GET_MONITORING_STATE", tabId: 11 },
      uiSender,
      deps,
    );
    expect(regFailedState).toMatchObject({
      ok: true,
      kind: "MONITORING_STATE",
      summary: {
        status: "unavailable",
        siteAccessMode: "persistent_origin",
      },
    });

    // 5. Successful sync registers script, but existing tab 11 stays "unavailable" until FIELD_MONITOR_READY
    const synced = await handleMonitoringMessage(
      { type: "SYNC_ORIGIN_PERMISSIONS" },
      uiSender,
      deps,
    );
    expect(synced).toEqual({
      ok: true,
      kind: "PERMISSIONS_SYNCED",
      authorizedOrigins: ["https://persistent.example"],
    });

    const preReadyState = await handleMonitoringMessage(
      { type: "GET_MONITORING_STATE", tabId: 11 },
      uiSender,
      deps,
    );
    expect(preReadyState).toMatchObject({
      ok: true,
      kind: "MONITORING_STATE",
      summary: { status: "unavailable" },
    });

    const contentSender11: chrome.runtime.MessageSender = {
      id: "ext-id-1",
      tab: tabsMap.get(11),
      origin: "https://persistent.example",
      frameId: 0,
    };
    const readyAck = await handleMonitoringMessage(
      { type: "FIELD_MONITOR_READY" },
      contentSender11,
      deps,
    );
    expect(readyAck).toEqual({ ok: true, kind: "MONITOR_READY_RECORDED" });

    const readyState = await handleMonitoringMessage(
      { type: "GET_MONITORING_STATE", tabId: 11 },
      uiSender,
      deps,
    );
    expect(readyState).toMatchObject({
      ok: true,
      kind: "MONITORING_STATE",
      summary: { status: "active", siteAccessMode: "persistent_origin" },
    });

    // 6. Permission revocation sends best-effort STOP_FIELD_MONITORING and rejects events even if sendMessage rejects
    grantedOrigins = [];
    sendMessageMock.mockRejectedValueOnce(new Error("Receiving end does not exist"));
    await handleMonitoringMessage(
      { type: "SYNC_ORIGIN_PERMISSIONS" },
      uiSender,
      deps,
    );
    expect(sendMessageMock).toHaveBeenCalledWith(11, {
      type: "STOP_FIELD_MONITORING",
    });
    expect(
      await sessionStore.hasReadyTab(11, "https://persistent.example"),
    ).toBe(false);

    const revokedEventRes = await handleMonitoringMessage(
      {
        type: "RECORD_FIELD_INTERACTIONS",
        interactions: [
          {
            eventId: "evt_after_revoke_1",
            fieldId: "f_1",
            controlKind: "input",
            fieldType: "email",
            sensitivityHint: "email",
            eventType: "input",
            inShadowDom: false,
            timestamp: 1_700_000_000_100,
            sequence: 1,
          },
        ],
      },
      contentSender11,
      deps,
    );
    expect(revokedEventRes.ok).toBe(false);

    // 7. Global pause notifies remaining ready tab 10 best-effort and clears readiness
    await handleMonitoringMessage(
      { type: "SET_GLOBAL_MONITORING", enabled: false },
      uiSender,
      deps,
    );
    expect(sendMessageMock).toHaveBeenCalledWith(10, {
      type: "STOP_FIELD_MONITORING",
    });
    expect(await sessionStore.hasReadyTab(10, "https://example.com")).toBe(
      false,
    );
  });

  it("rolls back ACTIVATE_TAB_MONITORING if the tab navigates or closes during injection", async () => {
    const localStorage = createMemoryStorage();
    const sessionStorage = createMemoryStorage();
    const monitoringStore = new ChromeStorageMonitoringStore(localStorage);
    const sessionStore = new ChromeSessionMonitoringStore(sessionStorage);

    const permissionsAdapter: ChromePermissionsAdapter = {
      getAll: () => Promise.resolve({ origins: [] }),
      contains: () => Promise.resolve(false),
      remove: () => Promise.resolve(true),
    };

    const tabsMap = new Map<number, chrome.tabs.Tab>([
      [15, makeFakeTab({ id: 15, url: "https://start.example/form", active: true })],
    ]);

    const uiSender: chrome.runtime.MessageSender = {
      id: "ext-id-1",
      url: "chrome-extension://ext-id-1/popup.html",
      origin: "chrome-extension://ext-id-1",
    };

    let triggerDuringInjection: (() => Promise<void>) | undefined;
    const executeScript = vi.fn(async () => {
      if (triggerDuringInjection) {
        await triggerDuringInjection();
      }
      return [{ documentId: "doc-1", frameId: 0, result: true }];
    });
    const scripting: ChromeScriptingAdapter = {
      executeScript,
      registerContentScripts: () => Promise.resolve(),
      updateContentScripts: () => Promise.resolve(),
      unregisterContentScripts: () => Promise.resolve(),
      getRegisteredContentScripts: () => Promise.resolve([]),
    };
    const scriptRegistry = new ScriptRegistry(scripting);
    const permissionsManager = new PermissionsManager(
      permissionsAdapter,
      monitoringStore,
      scriptRegistry,
    );
    const sendMessageMock = vi.fn(() => Promise.resolve());

    const deps = {
      runtimeId: "ext-id-1",
      monitoringStore,
      sessionStore,
      permissionsManager,
      scriptRegistry,
      hasMonitoringCapability: true,
      now: () => 1_700_000_000_000,
      tabs: {
        get: (tabId: number) => {
          const tab = tabsMap.get(tabId);
          return tab ? Promise.resolve(tab) : Promise.reject(new Error("Closed"));
        },
        query: () =>
          Promise.resolve([...tabsMap.values()].filter((t) => t.active)),
        sendMessage: sendMessageMock,
      },
    };

    // Navigation to another origin + early FIELD_MONITOR_READY during injection -> rolled back!
    triggerDuringInjection = async () => {
      await handleMonitoringMessage(
        { type: "FIELD_MONITOR_READY" },
        {
          id: "ext-id-1",
          tab: tabsMap.get(15),
          origin: "https://start.example",
          frameId: 0,
        },
        deps,
      );
      tabsMap.set(
        15,
        makeFakeTab({ id: 15, url: "https://other.example/evil", active: true }),
      );
    };

    const navResult = await handleMonitoringMessage(
      { type: "ACTIVATE_TAB_MONITORING", tabId: 15 },
      uiSender,
      deps,
    );
    expect(navResult.ok).toBe(false);
    expect(await sessionStore.hasActiveTab(15, "https://start.example")).toBe(
      false,
    );
    expect(await sessionStore.hasReadyTab(15, "https://start.example")).toBe(
      false,
    );
    expect(sendMessageMock).toHaveBeenCalledWith(15, {
      type: "STOP_FIELD_MONITORING",
    });

    // Tab close during injection -> rolled back cleanly
    tabsMap.set(
      15,
      makeFakeTab({ id: 15, url: "https://start.example/form", active: true }),
    );
    triggerDuringInjection = () => {
      tabsMap.delete(15);
      return Promise.resolve();
    };
    const closedResult = await handleMonitoringMessage(
      { type: "ACTIVATE_TAB_MONITORING", tabId: 15 },
      uiSender,
      deps,
    );
    expect(closedResult.ok).toBe(false);
    expect(await sessionStore.hasActiveTab(15, "https://start.example")).toBe(
      false,
    );
    expect(await sessionStore.hasReadyTab(15, "https://start.example")).toBe(
      false,
    );
  });

  it("reinjects eligible authorized tabs on unpause without auto-granting or prematurely marking active", async () => {
    const localStorage = createMemoryStorage();
    const sessionStorage = createMemoryStorage();
    const monitoringStore = new ChromeStorageMonitoringStore(localStorage);
    const sessionStore = new ChromeSessionMonitoringStore(sessionStorage);

    const grantedOrigins = ["https://persistent.example/*"];
    const permissionsAdapter: ChromePermissionsAdapter = {
      getAll: () => Promise.resolve({ origins: [...grantedOrigins] }),
      contains: (query) =>
        Promise.resolve(
          (query.origins ?? []).every((o) => grantedOrigins.includes(o)),
        ),
      remove: () => Promise.resolve(true),
    };

    const tabsMap = new Map<number, chrome.tabs.Tab>([
      [21, makeFakeTab({ id: 21, url: "https://persistent.example/a", active: true })],
      [22, makeFakeTab({ id: 22, url: "https://temp-tab.example/b", active: false })],
      [23, makeFakeTab({ id: 23, url: "https://unauthorized.example/c", active: false })],
      [
        24,
        makeFakeTab({
          id: 24,
          url: "https://persistent.example/incog",
          incognito: true,
        }),
      ],
    ]);

    let registered: chrome.scripting.RegisteredContentScript[] = [];
    const executeScript = vi.fn(
      () =>
        Promise.resolve([
          { frameId: 0, result: true },
        ]) as Promise<chrome.scripting.InjectionResult<unknown>[]>,
    );
    const scripting: ChromeScriptingAdapter = {
      executeScript,
      registerContentScripts: (scripts) => {
        registered = [...scripts];
        return Promise.resolve();
      },
      updateContentScripts: (scripts) => {
        registered = [...scripts];
        return Promise.resolve();
      },
      unregisterContentScripts: () => {
        registered = [];
        return Promise.resolve();
      },
      getRegisteredContentScripts: () => Promise.resolve([...registered]),
    };

    const scriptRegistry = new ScriptRegistry(scripting);
    const permissionsManager = new PermissionsManager(
      permissionsAdapter,
      monitoringStore,
      scriptRegistry,
    );
    const sendMessageMock = vi.fn(() => Promise.resolve());

    const deps = {
      runtimeId: "ext-id-1",
      monitoringStore,
      sessionStore,
      permissionsManager,
      scriptRegistry,
      hasMonitoringCapability: true,
      now: () => 1_700_000_000_000,
      tabs: {
        get: (tabId: number) => {
          const tab = tabsMap.get(tabId);
          return tab ? Promise.resolve(tab) : Promise.reject(new Error("Missing"));
        },
        query: () => Promise.resolve([...tabsMap.values()]),
        sendMessage: sendMessageMock,
      },
    };

    const uiSender: chrome.runtime.MessageSender = {
      id: "ext-id-1",
      url: "chrome-extension://ext-id-1/popup.html",
      origin: "chrome-extension://ext-id-1",
    };

    await handleMonitoringMessage(
      { type: "SYNC_ORIGIN_PERMISSIONS" },
      uiSender,
      deps,
    );
    await sessionStore.addActiveTab(22, "https://temp-tab.example");
    await sessionStore.addReadyTab(21, "https://persistent.example");
    await sessionStore.addReadyTab(22, "https://temp-tab.example");

    // Global pause tears down ready tabs 21 & 22
    await handleMonitoringMessage(
      { type: "SET_GLOBAL_MONITORING", enabled: false },
      uiSender,
      deps,
    );
    expect(sendMessageMock).toHaveBeenCalledWith(21, {
      type: "STOP_FIELD_MONITORING",
    });
    expect(sendMessageMock).toHaveBeenCalledWith(22, {
      type: "STOP_FIELD_MONITORING",
    });

    executeScript.mockClear();
    // Global unpause reinjects tab 21 (allFrames: true) and tab 22 (frameIds: [0]);
    // never touches unauthorized tab 23 or incognito tab 24.
    await handleMonitoringMessage(
      { type: "SET_GLOBAL_MONITORING", enabled: true },
      uiSender,
      deps,
    );
    expect(executeScript).toHaveBeenCalledTimes(2);
    expect(executeScript).toHaveBeenCalledWith({
      target: { tabId: 21, allFrames: true },
      files: [CONTENT_FIELD_MONITOR_FILE],
    });
    expect(executeScript).toHaveBeenCalledWith({
      target: { tabId: 22, frameIds: [0] },
      files: [CONTENT_FIELD_MONITOR_FILE],
    });

    // Without FIELD_MONITOR_READY handshake, status remains "unavailable" (honest)
    expect(
      await handleMonitoringMessage(
        { type: "GET_MONITORING_STATE", tabId: 21 },
        uiSender,
        deps,
      ),
    ).toMatchObject({
      ok: true,
      kind: "MONITORING_STATE",
      summary: { status: "unavailable" },
    });

    // Once reinjected script completes readiness handshake, status becomes "active"
    await handleMonitoringMessage(
      { type: "FIELD_MONITOR_READY" },
      {
        id: "ext-id-1",
        tab: tabsMap.get(21),
        origin: "https://persistent.example",
        frameId: 0,
      },
      deps,
    );
    expect(
      await handleMonitoringMessage(
        { type: "GET_MONITORING_STATE", tabId: 21 },
        uiSender,
        deps,
      ),
    ).toMatchObject({
      ok: true,
      kind: "MONITORING_STATE",
      summary: { status: "active" },
    });

    // Pause origin -> fails reinjection on unpause -> remains "unavailable"
    await handleMonitoringMessage(
      {
        type: "SET_ORIGIN_PAUSED",
        pageOrigin: "https://persistent.example",
        paused: true,
      },
      uiSender,
      deps,
    );
    executeScript.mockRejectedValueOnce(new Error("Tab no longer accessible"));
    await handleMonitoringMessage(
      {
        type: "SET_ORIGIN_PAUSED",
        pageOrigin: "https://persistent.example",
        paused: false,
      },
      uiSender,
      deps,
    );
    expect(
      await handleMonitoringMessage(
        { type: "GET_MONITORING_STATE", tabId: 21 },
        uiSender,
        deps,
      ),
    ).toMatchObject({
      ok: true,
      kind: "MONITORING_STATE",
      summary: { status: "unavailable" },
    });
  });

  it("prevents stale FIELD_MONITOR_READY from recreating readiness after concurrent cleanup, navigation, or tab closure", async () => {
    const localStorage = createMemoryStorage();
    const sessionStorage = createMemoryStorage();
    const monitoringStore = new ChromeStorageMonitoringStore(localStorage);
    const sessionStore = new ChromeSessionMonitoringStore(sessionStorage);

    let grantedOrigins: string[] = [];
    const deferredContains: {
      pending: Array<() => void>;
    } = { pending: [] };
    let holdContains = false;

    const permissionsAdapter: ChromePermissionsAdapter = {
      getAll: () => Promise.resolve({ origins: [...grantedOrigins] }),
      contains: (query) => {
        const patterns = query.origins ?? [];
        const answer =
          patterns.length > 0 &&
          patterns.every((pattern) => grantedOrigins.includes(pattern));
        if (!holdContains) {
          return Promise.resolve(answer);
        }
        return new Promise<boolean>((resolve) => {
          deferredContains.pending.push(() => {
            resolve(answer);
          });
        });
      },
      remove: () => Promise.resolve(true),
    };

    const tabsMap = new Map<number, chrome.tabs.Tab>([
      [30, makeFakeTab({ id: 30, url: "https://temp-race.example/form", active: true })],
      [31, makeFakeTab({ id: 31, url: "https://perm-race.example/form", active: true })],
    ]);

    const permissionsManager = new PermissionsManager(
      permissionsAdapter,
      monitoringStore,
    );
    const deps = {
      runtimeId: "ext-id-1",
      monitoringStore,
      sessionStore,
      permissionsManager,
      hasMonitoringCapability: true,
      now: () => 1_700_000_000_000,
      tabs: {
        get: (tabId: number) => {
          const tab = tabsMap.get(tabId);
          return tab ? Promise.resolve(tab) : Promise.reject(new Error("Closed"));
        },
        query: () => Promise.resolve([...tabsMap.values()]),
      },
    };

    // Case 1: FIELD_MONITOR_READY passes initial activeTab check, yields on permissions.contains,
    // and tab cleanup removes activeTab BEFORE permission check resolves -> must NOT write readyTabs.
    await sessionStore.addActiveTab(30, "https://temp-race.example");
    holdContains = true;
    const readyPromise1 = handleMonitoringMessage(
      { type: "FIELD_MONITOR_READY" },
      {
        id: "ext-id-1",
        tab: tabsMap.get(30),
        origin: "https://temp-race.example",
        frameId: 0,
      },
      deps,
    );
    await vi.waitFor(() => {
      expect(deferredContains.pending).toHaveLength(1);
    });
    await handleTabRemovedCleanup(30, sessionStore);
    holdContains = false;
    deferredContains.pending.shift()?.();
    const res1 = await readyPromise1;
    expect(res1.ok).toBe(false);
    expect(await sessionStore.hasReadyTab(30, "https://temp-race.example")).toBe(
      false,
    );

    // Case 2: Persistent tab starts FIELD_MONITOR_READY, yields on permissions.contains,
    // and navigates to a new origin BEFORE check resolves -> must NOT write readyTabs.
    grantedOrigins = ["https://perm-race.example/*"];
    holdContains = true;
    const readyPromise2 = handleMonitoringMessage(
      { type: "FIELD_MONITOR_READY" },
      {
        id: "ext-id-1",
        tab: tabsMap.get(31),
        origin: "https://perm-race.example",
        frameId: 0,
      },
      deps,
    );
    await vi.waitFor(() => {
      expect(deferredContains.pending).toHaveLength(1);
    });
    tabsMap.set(
      31,
      makeFakeTab({ id: 31, url: "https://evil.example/landing", active: true }),
    );
    await handleTabUpdatedCleanup(
      31,
      { url: "https://evil.example/landing" },
      sessionStore,
    );
    holdContains = false;
    deferredContains.pending.shift()?.();
    const res2 = await readyPromise2;
    expect(res2.ok).toBe(false);
    expect(await sessionStore.hasReadyTab(31, "https://perm-race.example")).toBe(
      false,
    );

    // Case 3: Tab closes AFTER initial auth & tabs.get already succeeded (yielding at the
    // final revalidation permissions.contains right before addReadyTabIfAuthorized) -> blocked by cleanup epoch.
    tabsMap.set(
      31,
      makeFakeTab({ id: 31, url: "https://perm-race.example/form", active: true }),
    );
    holdContains = true;
    const readyPromise3 = handleMonitoringMessage(
      { type: "FIELD_MONITOR_READY" },
      {
        id: "ext-id-1",
        tab: tabsMap.get(31),
        origin: "https://perm-race.example",
        frameId: 0,
      },
      deps,
    );
    // Resolve first permissions.contains (inside authorizeContentSender) so execution reaches
    // the second permissions.contains revalidation right after tabs.get
    await vi.waitFor(() => {
      expect(deferredContains.pending).toHaveLength(1);
    });
    deferredContains.pending.shift()?.();
    await vi.waitFor(() => {
      expect(deferredContains.pending).toHaveLength(1);
    });
    tabsMap.delete(31);
    await handleTabRemovedCleanup(31, sessionStore);
    holdContains = false;
    deferredContains.pending.shift()?.();
    const res3 = await readyPromise3;
    expect(res3.ok).toBe(false);
    expect(await sessionStore.hasReadyTab(31, "https://perm-race.example")).toBe(
      false,
    );

    // Case 4: Valid un-interrupted handshake still establishes readiness cleanly.
    holdContains = false;
    tabsMap.set(
      31,
      makeFakeTab({ id: 31, url: "https://perm-race.example/form", active: true }),
    );
    const validRes = await handleMonitoringMessage(
      { type: "FIELD_MONITOR_READY" },
      {
        id: "ext-id-1",
        tab: tabsMap.get(31),
        origin: "https://perm-race.example",
        frameId: 0,
      },
      deps,
    );
    expect(validRes).toEqual({ ok: true, kind: "MONITOR_READY_RECORDED" });
    expect(await sessionStore.hasReadyTab(31, "https://perm-race.example")).toBe(
      true,
    );
  });

  it("clears readiness on matching FIELD_MONITOR_STOPPED and blocks cross-origin clearing", async () => {
    const localStorage = createMemoryStorage();
    const sessionStorage = createMemoryStorage();
    const monitoringStore = new ChromeStorageMonitoringStore(localStorage);
    const sessionStore = new ChromeSessionMonitoringStore(sessionStorage);

    const permissionsAdapter: ChromePermissionsAdapter = {
      getAll: () => Promise.resolve({ origins: [] }),
      contains: () => Promise.resolve(false),
      remove: () => Promise.resolve(false),
    };
    const permissionsManager = new PermissionsManager(
      permissionsAdapter,
      monitoringStore,
    );
    const tab = makeFakeTab({
      id: 50,
      url: "http://localhost:3000/dynamic-form/",
      active: true,
    });

    const deps = {
      runtimeId: "ext-id-stop",
      monitoringStore,
      sessionStore,
      permissionsManager,
      tabs: {
        get: () => Promise.resolve(tab),
        query: () => Promise.resolve([tab]),
      },
      hasMonitoringCapability: true,
      now: () => 1_700_000_000_000,
    };

    await sessionStore.addActiveTab(50, "http://localhost:3000");
    await sessionStore.addReadyTab(50, "http://localhost:3000");

    // Cross-origin frame cannot clear top-frame readiness
    const crossOriginStop = await handleMonitoringMessage(
      { type: "FIELD_MONITOR_STOPPED" },
      {
        id: "ext-id-stop",
        tab,
        origin: "https://other.example",
        frameId: 2,
      },
      deps,
    );
    expect(crossOriginStop).toEqual({
      ok: true,
      kind: "MONITOR_STOPPED_RECORDED",
    });
    expect(await sessionStore.hasReadyTab(50, "http://localhost:3000")).toBe(
      true,
    );

    // Untrusted / incognito senders are rejected
    const incognitoStop = await handleMonitoringMessage(
      { type: "FIELD_MONITOR_STOPPED" },
      {
        id: "ext-id-stop",
        tab: makeFakeTab({ id: 50, incognito: true }),
        origin: "http://localhost:3000",
        frameId: 0,
      },
      deps,
    );
    expect(incognitoStop.ok).toBe(false);

    // Matching sender clears readyTabs and flips status to unavailable
    const matchedStop = await handleMonitoringMessage(
      { type: "FIELD_MONITOR_STOPPED" },
      {
        id: "ext-id-stop",
        tab,
        origin: "http://localhost:3000",
        frameId: 0,
      },
      deps,
    );
    expect(matchedStop).toEqual({
      ok: true,
      kind: "MONITOR_STOPPED_RECORDED",
    });
    expect(await sessionStore.hasReadyTab(50, "http://localhost:3000")).toBe(
      false,
    );

    const summaryRes = await handleMonitoringMessage(
      { type: "GET_MONITORING_STATE", tabId: 50 },
      {
        id: "ext-id-stop",
        origin: "chrome-extension://ext-id-stop",
        url: "chrome-extension://ext-id-stop/popup.html",
      },
      deps,
    );
    expect(summaryRes.ok).toBe(true);
    if (summaryRes.ok && summaryRes.kind === "MONITORING_STATE") {
      expect(summaryRes.summary.status).toBe("unavailable");
    }
  });

  it("reinjects a paused cross-origin persistent subframe when its origin is unpaused", async () => {
    const localStorage = createMemoryStorage();
    const sessionStorage = createMemoryStorage();
    const monitoringStore = new ChromeStorageMonitoringStore(localStorage);
    const sessionStore = new ChromeSessionMonitoringStore(sessionStorage);

    const permissionsAdapter: ChromePermissionsAdapter = {
      getAll: () =>
        Promise.resolve({
          origins: ["https://parent.example/*", "https://child.example/*"],
        }),
      contains: (query) =>
        Promise.resolve(
          (query.origins ?? []).every((o) =>
            ["https://parent.example/*", "https://child.example/*"].includes(o),
          ),
        ),
      remove: () => Promise.resolve(true),
    };

    const executeScript = vi.fn<
      (
        injection: chrome.scripting.ScriptInjection<unknown[], unknown>,
      ) => Promise<chrome.scripting.InjectionResult<unknown>[]>
    >(() =>
      Promise.resolve([
        { frameId: 0, result: undefined },
      ] as chrome.scripting.InjectionResult<unknown>[]),
    );
    const scriptRegistry = new ScriptRegistry({
      executeScript,
      registerContentScripts: vi.fn(() => Promise.resolve()),
      updateContentScripts: vi.fn(() => Promise.resolve()),
      unregisterContentScripts: vi.fn(() => Promise.resolve()),
      getRegisteredContentScripts: vi.fn(() => Promise.resolve([])),
    });

    const parentTab = makeFakeTab({
      id: 60,
      url: "https://parent.example/checkout",
      active: true,
    });
    const sendMessageMock = vi.fn(() => Promise.resolve({ ok: true }));

    const deps = {
      runtimeId: "ext-id-subframe",
      monitoringStore,
      sessionStore,
      permissionsManager: new PermissionsManager(
        permissionsAdapter,
        monitoringStore,
        scriptRegistry,
      ),
      scriptRegistry,
      tabs: {
        get: (tabId: number) =>
          tabId === 60
            ? Promise.resolve(parentTab)
            : Promise.reject(new Error("Missing tab")),
        query: () => Promise.resolve([parentTab]),
        sendMessage: sendMessageMock,
      },
      hasMonitoringCapability: true,
      now: () => 1_700_000_000_000,
    };

    const uiSender: chrome.runtime.MessageSender = {
      id: "ext-id-subframe",
      url: "chrome-extension://ext-id-subframe/dashboard.html",
      origin: "chrome-extension://ext-id-subframe",
    };

    await handleMonitoringMessage({ type: "SYNC_ORIGIN_PERMISSIONS" }, uiSender, deps);

    await handleMonitoringMessage(
      { type: "FIELD_MONITOR_READY" },
      {
        id: "ext-id-subframe",
        tab: parentTab,
        origin: "https://parent.example",
        frameId: 0,
        documentId: "doc_parent_0",
      },
      deps,
    );
    await handleMonitoringMessage(
      { type: "FIELD_MONITOR_READY" },
      {
        id: "ext-id-subframe",
        tab: parentTab,
        origin: "https://child.example",
        frameId: 7,
        documentId: "doc_child_7",
      },
      deps,
    );

    await handleMonitoringMessage(
      { type: "SET_ORIGIN_PAUSED", pageOrigin: "https://child.example", paused: true },
      uiSender,
      deps,
    );
    expect(sendMessageMock).toHaveBeenCalledWith(
      60,
      { type: "STOP_FIELD_MONITORING" },
      "doc_child_7",
    );
    expect(
      await sessionStore.hasReadyNetworkFrame(60, 7, "https://child.example", "doc_child_7"),
    ).toBe(false);

    executeScript.mockClear();
    await handleMonitoringMessage(
      { type: "SET_ORIGIN_PAUSED", pageOrigin: "https://child.example", paused: false },
      uiSender,
      deps,
    );

    expect(executeScript).toHaveBeenCalledWith(
      expect.objectContaining({
        files: [CONTENT_FIELD_MONITOR_FILE],
        target: expect.objectContaining({ tabId: 60 }),
      }),
    );
    const callArg = executeScript.mock.calls[0]?.[0];
    const target = callArg?.target as
      | { tabId: number; allFrames?: boolean; frameIds?: number[] }
      | undefined;
    expect(
      target?.allFrames === true || target?.frameIds?.includes(7) === true,
    ).toBe(true);
  });
});
