import { describe, expect, it } from "vitest";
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
    expect(cleanSession).toEqual({ activeTabs: [], readyTabs: [] });
    expect(env1.sessionStorage.rawData.get(SESSION_STORAGE_KEY)).toEqual({
      activeTabs: [],
      readyTabs: [],
    });

    // Legacy WS2 session storage migration adds empty readyTabs cleanly
    env1.sessionStorage.rawData.set(SESSION_STORAGE_KEY, {
      activeTabs: [{ tabId: 22, pageOrigin: "https://legacy.example" }],
    });
    const migratedSession = await env2Session.getState();
    expect(migratedSession).toEqual({
      activeTabs: [{ tabId: 22, pageOrigin: "https://legacy.example" }],
      readyTabs: [],
    });
  });
});
