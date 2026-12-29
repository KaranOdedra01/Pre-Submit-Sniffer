import { afterEach, describe, expect, it, vi } from "vitest";
import {
  getSharedRuntimeDepsForTesting,
  handleRuntimeMessage,
  registerServiceWorkerListeners,
  resetServiceWorkerListenersForTesting,
} from "../extension/src/background/service-worker.js";
import {
  isExtensionRuntimeRequest,
  isExtensionRuntimeResponse,
  isMonitoringRuntimeRequest,
  isMonitoringRuntimeResponse,
} from "../extension/src/shared/validation.js";

const mockManifest = {
  name: "Pre-Submit Sniffer",
  version: "0.1.0",
  permissions: [] as string[],
};

describe("M0 runtime message validation and service worker handler", () => {
  it("accepts a valid GET_EXTENSION_STATUS request from the extension", () => {
    const request = { type: "GET_EXTENSION_STATUS" };
    expect(isExtensionRuntimeRequest(request)).toBe(true);

    const response = handleRuntimeMessage(
      request,
      { id: "ext-id-1" },
      "ext-id-1",
      mockManifest,
      1_700_000_000_000,
    );

    expect(isExtensionRuntimeResponse(response)).toBe(true);
    expect(response).toEqual({
      ok: true,
      extensionName: "Pre-Submit Sniffer",
      extensionVersion: "0.1.0",
      serviceWorkerStartedAt: 1_700_000_000_000,
      permissionsDeclared: [],
    });
  });

  it("rejects untrusted or missing sender IDs", () => {
    const mismatched = handleRuntimeMessage(
      { type: "GET_EXTENSION_STATUS" },
      { id: "other-extension" },
      "ext-id-1",
      mockManifest,
    );
    const missing = handleRuntimeMessage(
      { type: "GET_EXTENSION_STATUS" },
      {},
      "ext-id-1",
      mockManifest,
    );

    expect(isExtensionRuntimeResponse(mismatched)).toBe(true);
    expect(mismatched).toEqual({
      ok: false,
      errorCode: "INVALID_REQUEST",
      message: "Rejected message from an untrusted sender.",
    });
    expect(missing).toEqual({
      ok: false,
      errorCode: "INVALID_REQUEST",
      message: "Rejected message from an untrusted sender.",
    });
  });

  it("rejects malformed or unknown runtime requests", () => {
    expect(isExtensionRuntimeRequest(null)).toBe(false);
    expect(isExtensionRuntimeRequest([])).toBe(false);
    expect(isExtensionRuntimeRequest("GET_EXTENSION_STATUS")).toBe(false);
    expect(isExtensionRuntimeRequest({ type: "UNKNOWN_ACTION" })).toBe(false);

    const response = handleRuntimeMessage(
      { type: "UNKNOWN_ACTION" },
      { id: "ext-id-1" },
      "ext-id-1",
      mockManifest,
    );

    expect(response).toEqual({
      ok: false,
      errorCode: "INVALID_REQUEST",
      message: "Unsupported or malformed runtime request.",
    });
  });

  it("accepts valid error responses and rejects malformed responses in type guard", () => {
    expect(
      isExtensionRuntimeResponse({
        ok: false,
        errorCode: "INTERNAL_ERROR",
        message: "Failed to gather extension status.",
      }),
    ).toBe(true);

    expect(
      isExtensionRuntimeResponse({
        ok: true,
        extensionName: "Pre-Submit Sniffer",
        extensionVersion: "0.1.0",
        serviceWorkerStartedAt: Number.NaN,
        permissionsDeclared: [],
      }),
    ).toBe(false);

    expect(
      isExtensionRuntimeResponse({
        ok: false,
        errorCode: "UNKNOWN",
        message: "bad",
      }),
    ).toBe(false);
  });

  describe("registerServiceWorkerListeners", () => {
    it.each(["missing", "throw", "reject"])("keeps monitoring off if storage isolation fails (%s)", async failure => {
      type Listener = (message: unknown, sender: chrome.runtime.MessageSender,
        reply: (value: unknown) => void) => boolean;
      let receive!: Listener;
      let installed!: () => void;
      let added!: () => void;
      const get = vi.fn().mockResolvedValue({});
      const set = vi.fn().mockResolvedValue(undefined);
      const getAll = vi.fn().mockResolvedValue({ origins: [] });
      const setAccessLevel = vi.fn(() => {
        if (failure === "throw") throw new Error("private platform detail");
        return Promise.reject(new Error("private platform detail"));
      });
      const ignore = { addListener: vi.fn() };
      (globalThis as {chrome?: unknown}).chrome = {
        runtime: {
          id: "fixture",
          onMessage: { addListener: (fn: Listener) => { receive = fn; } },
          onInstalled: { addListener: (fn: () => void) => { installed = fn; } },
        },
        storage: {
          local: { get, set, ...(failure === "missing" ? {} : { setAccessLevel }) },
          session: { get: vi.fn().mockResolvedValue({}), set: vi.fn().mockResolvedValue(undefined) },
        },
        tabs: { onUpdated: ignore, onRemoved: ignore },
        permissions: { getAll, onAdded: { addListener: (fn: () => void) => { added = fn; } }, onRemoved: ignore },
      };
      registerServiceWorkerListeners();
      installed();
      added();
      const send = (type: string) => new Promise(resolve => {
        receive({ type }, { id: "fixture", url: "chrome-extension://fixture/popup.html" }, resolve);
      });
      expect(await send("PSS_HISTORY")).toBe(false);
      expect(await send("SYNC_ORIGIN_PERMISSIONS")).toMatchObject({
        ok: false, message: "Private storage access is unavailable.",
      });
      if (failure !== "missing") expect(setAccessLevel).toHaveBeenCalledWith({ accessLevel: "TRUSTED_CONTEXTS" });
      expect(get).not.toHaveBeenCalled();
      expect(set).not.toHaveBeenCalled();
      expect(getAll).not.toHaveBeenCalled();
    });

    afterEach(() => {
      resetServiceWorkerListenersForTesting();
      delete (globalThis as { chrome?: unknown }).chrome;
    });

    it("responds synchronously and handles internal errors safely without duplicate listeners", () => {
      type Listener = (
        message: unknown,
        sender: chrome.runtime.MessageSender,
        sendResponse: (response: unknown) => void,
      ) => boolean;

      const registeredListeners: Listener[] = [];
      const getManifest = vi.fn(() => mockManifest);

      (globalThis as { chrome?: unknown }).chrome = {
        runtime: {
          id: "ext-id-1",
          getManifest,
          onMessage: {
            addListener: (listener: Listener) => {
              registeredListeners.push(listener);
            },
          },
        },
      };

      registerServiceWorkerListeners();
      registerServiceWorkerListeners();
      expect(registeredListeners).toHaveLength(1);
      const registeredListener = registeredListeners[0];

      const sendResponse = vi.fn();
      const keepChannelOpen = registeredListener?.(
        { type: "GET_EXTENSION_STATUS" },
        { id: "ext-id-1" },
        sendResponse,
      );

      expect(keepChannelOpen).toBe(false);
      expect(sendResponse).toHaveBeenCalledWith(
        expect.objectContaining({
          ok: true,
          extensionName: "Pre-Submit Sniffer",
        }),
      );

      getManifest.mockImplementationOnce(() => {
        throw new Error("manifest error");
      });
      const errorResponse = vi.fn();
      registeredListener?.(
        { type: "GET_EXTENSION_STATUS" },
        { id: "ext-id-1" },
        errorResponse,
      );
      expect(errorResponse).toHaveBeenCalledWith({
        ok: false,
        errorCode: "INTERNAL_ERROR",
        message: "Failed to gather extension status.",
      });
    });

    it("routes async M1 runtime requests with return true and validates WS2 contracts", async () => {
      expect(
        isMonitoringRuntimeRequest({
          type: "ACTIVATE_TAB_MONITORING",
          tabId: 5,
        }),
      ).toBe(true);
      expect(
        isMonitoringRuntimeRequest({
          type: "ACTIVATE_TAB_MONITORING",
          tabId: -1,
        }),
      ).toBe(false);
      expect(
        isMonitoringRuntimeRequest({
          type: "SYNC_ORIGIN_PERMISSIONS",
        }),
      ).toBe(true);
      expect(
        isMonitoringRuntimeRequest({
          type: "SYNC_ORIGIN_PERMISSIONS",
          origins: ["https://spoofed.example"],
        }),
      ).toBe(false);
      expect(
        isMonitoringRuntimeResponse({
          ok: true,
          kind: "TAB_ACTIVATED",
          tabId: 5,
          pageOrigin: "https://example.com",
          siteAccessMode: "active_tab_temporary",
        }),
      ).toBe(true);
      expect(
        isMonitoringRuntimeResponse({
          ok: true,
          kind: "PERMISSIONS_SYNCED",
          authorizedOrigins: ["https://example.com"],
        }),
      ).toBe(true);

      type Listener = (
        message: unknown,
        sender: chrome.runtime.MessageSender,
        sendResponse: (response: unknown) => void,
      ) => boolean;
      type VoidListener = () => void;
      type TabRemovedListener = (tabId: number) => void;
      type TabUpdatedListener = (
        tabId: number,
        changeInfo: chrome.tabs.TabChangeInfo,
      ) => void;

      const tabsSendMessages: Array<{ tabId: number; msg: unknown }> = [];
      let registeredMessageListener: Listener | undefined;
      let onInstalledListener: VoidListener | undefined;
      let permissionsAddedListener: VoidListener | undefined;
      let permissionsRemovedListener: VoidListener | undefined;
      let tabRemovedListener: TabRemovedListener | undefined;
      let tabUpdatedListener: TabUpdatedListener | undefined;

      const localMap = new Map<string, unknown>();
      const sessionMap = new Map<string, unknown>();
      const grantedOrigins = new Set<string>(["https://example.com/*"]);

      (globalThis as { chrome?: unknown }).chrome = {
        runtime: {
          id: "ext-id-1",
          getManifest: () => mockManifest,
          onMessage: {
            addListener: (listener: Listener) => {
              registeredMessageListener = listener;
            },
          },
          onInstalled: {
            addListener: (listener: VoidListener) => {
              onInstalledListener = listener;
            },
          },
        },
        storage: {
          local: {
            setAccessLevel: vi.fn().mockResolvedValue(undefined),
            getKeys: () => Promise.resolve([...localMap.keys()]),
            get: (keys: string | string[]) => Promise.resolve(Object.fromEntries(
              [keys].flat().map((key) => [key, localMap.get(key)]),
            )),
            set: (items: Record<string, unknown>) => {
              for (const [k, v] of Object.entries(items)) {
                localMap.set(k, v);
              }
              return Promise.resolve();
            },
          },
          session: {
            setAccessLevel: vi.fn().mockResolvedValue(undefined),
            get: (keys: string | string[]) => Promise.resolve(Object.fromEntries(
              [keys].flat().map(key => [key, sessionMap.get(key)]),
            )),
            set: (items: Record<string, unknown>) => {
              for (const [k, v] of Object.entries(items)) {
                sessionMap.set(k, v);
              }
              return Promise.resolve();
            },
          },
        },
        permissions: {
          getAll: () => Promise.resolve({ origins: [...grantedOrigins] }),
          contains: (query: chrome.permissions.Permissions) =>
            Promise.resolve(
              (query.origins ?? []).every((o) => grantedOrigins.has(o)),
            ),
          remove: () => Promise.resolve(true),
          onAdded: {
            addListener: (listener: VoidListener) => {
              permissionsAddedListener = listener;
            },
          },
          onRemoved: {
            addListener: (listener: VoidListener) => {
              permissionsRemovedListener = listener;
            },
          },
        },
        tabs: {
          get: () =>
            Promise.resolve({
              id: 5,
              active: true,
              incognito: false,
              url: "https://example.com/form?token=secret",
            }),
          query: () =>
            Promise.resolve([
              {
                id: 5,
                active: true,
                incognito: false,
                url: "https://example.com/form?token=secret",
              },
            ]),
          sendMessage: (tabId: number, msg: unknown) => {
            tabsSendMessages.push({ tabId, msg });
            return Promise.resolve({ ok: true });
          },
          onRemoved: {
            addListener: (listener: TabRemovedListener) => {
              tabRemovedListener = listener;
            },
          },
          onUpdated: {
            addListener: (listener: TabUpdatedListener) => {
              tabUpdatedListener = listener;
            },
          },
        },
      };

      registerServiceWorkerListeners();
      expect(registeredMessageListener).toBeDefined();
      expect(onInstalledListener).toBeDefined();
      expect(permissionsAddedListener).toBeDefined();
      expect(permissionsRemovedListener).toBeDefined();
      expect(tabRemovedListener).toBeDefined();
      expect(tabUpdatedListener).toBeDefined();

      const uiSender: chrome.runtime.MessageSender = {
        id: "ext-id-1",
        origin: "chrome-extension://ext-id-1",
        url: "chrome-extension://ext-id-1/popup.html",
      };

      // Trigger onInstalled listener and verify persisted authorizedOrigins synced
      onInstalledListener?.();
      await vi.waitFor(() => {
        expect(sessionMap.get("pss_m1_state_v1")).toMatchObject({
          authorizedOrigins: ["https://example.com"],
        });
      });

      // Trigger permissions.onAdded and permissions.onRemoved listeners
      grantedOrigins.add("https://added.example/*");
      permissionsAddedListener?.();
      await vi.waitFor(() => {
        expect(sessionMap.get("pss_m1_state_v1")).toMatchObject({
          authorizedOrigins: ["https://example.com", "https://added.example"],
        });
      });

      // Mark tab 5 ready for persistent origin https://example.com, then revoke permission via permissions.onRemoved
      const readyRes = await new Promise<unknown>((resolve) => {
        registeredMessageListener?.(
          { type: "FIELD_MONITOR_READY" },
          {
            id: "ext-id-1",
            tab: {
              id: 5,
              active: true,
              incognito: false,
              url: "https://example.com/form?token=secret",
            } as chrome.tabs.Tab,
            origin: "https://example.com",
            frameId: 0,
          },
          (res) => {
            resolve(res);
          },
        );
      });
      expect(readyRes).toEqual({ ok: true, kind: "MONITOR_READY_RECORDED" });
      expect(sessionMap.get("pss_m1_session_v1")).toEqual({
        activeTabs: [],
        readyTabs: [{ tabId: 5, pageOrigin: "https://example.com" }],
        readyNetworkFrames: [],
      });

      grantedOrigins.delete("https://example.com/*");
      permissionsRemovedListener?.();
      await vi.waitFor(() => {
        expect(sessionMap.get("pss_m1_state_v1")).toMatchObject({
          authorizedOrigins: ["https://added.example"],
        });
        expect(sessionMap.get("pss_m1_session_v1")).toEqual({
          activeTabs: [],
          readyTabs: [],
          readyNetworkFrames: [],
        });
      });
      expect(tabsSendMessages).toContainEqual({
        tabId: 5,
        msg: { type: "STOP_FIELD_MONITORING" },
      });

      // Restore https://example.com and remove https://added.example for downstream assertions
      grantedOrigins.add("https://example.com/*");
      grantedOrigins.delete("https://added.example/*");
      permissionsRemovedListener?.();
      await vi.waitFor(() => {
        expect(sessionMap.get("pss_m1_state_v1")).toMatchObject({
          authorizedOrigins: ["https://example.com"],
        });
      });

      // Activate tab 5 via runtime.onMessage, then verify tabs.onUpdated and tabs.onRemoved clean up session storage
      const activateResponse = await new Promise<unknown>((resolve) => {
        const keepChannelOpen = registeredMessageListener?.(
          { type: "ACTIVATE_TAB_MONITORING", tabId: 5 },
          uiSender,
          (res) => {
            resolve(res);
          },
        );
        expect(keepChannelOpen).toBe(true);
      });
      expect(activateResponse).toEqual({
        ok: true,
        kind: "TAB_ACTIVATED",
        tabId: 5,
        pageOrigin: "https://example.com",
        siteAccessMode: "active_tab_temporary",
      });
      expect(sessionMap.get("pss_m1_session_v1")).toEqual({
        activeTabs: [{ tabId: 5, pageOrigin: "https://example.com" }],
        readyTabs: [],
        readyNetworkFrames: [],
      });

      tabUpdatedListener?.(5, { status: "loading" });
      await vi.waitFor(() => {
        expect(sessionMap.get("pss_m1_session_v1")).toEqual({
          activeTabs: [],
          readyTabs: [],
          readyNetworkFrames: [],
        });
      });

      await new Promise<unknown>((resolve) => {
        registeredMessageListener?.(
          { type: "ACTIVATE_TAB_MONITORING", tabId: 5 },
          uiSender,
          (res) => {
            resolve(res);
          },
        );
      });
      expect(sessionMap.get("pss_m1_session_v1")).toEqual({
        activeTabs: [{ tabId: 5, pageOrigin: "https://example.com" }],
        readyTabs: [],
        readyNetworkFrames: [],
      });

      tabRemovedListener?.(5);
      await vi.waitFor(() => {
        expect(sessionMap.get("pss_m1_session_v1")).toEqual({
          activeTabs: [],
          readyTabs: [],
          readyNetworkFrames: [],
        });
      });

      const responsePromise = new Promise<unknown>((resolve) => {
        const keepChannelOpen = registeredMessageListener?.(
          { type: "SYNC_ORIGIN_PERMISSIONS" },
          uiSender,
          (res) => {
            resolve(res);
          },
        );
        expect(keepChannelOpen).toBe(true);
      });

      const response = await responsePromise;
      expect(response).toEqual({
        ok: true,
        kind: "PERMISSIONS_SYNCED",
        authorizedOrigins: ["https://example.com"],
      });
    });

    it("shares singleton deps across concurrent Chrome listeners, avoids stale permission/storage overwrites, and recovers after reset", async () => {
      type MessageListener = (
        message: unknown,
        sender: chrome.runtime.MessageSender,
        sendResponse: (response: unknown) => void,
      ) => boolean;
      type VoidListener = () => void;
      type TabRemovedListener = (tabId: number) => void;
      type TabUpdatedListener = (
        tabId: number,
        changeInfo: chrome.tabs.TabChangeInfo,
      ) => void;

      let onMessageListener: MessageListener | undefined;
      let onInstalledListener: VoidListener | undefined;
      let permissionsAddedListener: VoidListener | undefined;
      let permissionsRemovedListener: VoidListener | undefined;
      let tabRemovedListener: TabRemovedListener | undefined;
      let tabUpdatedListener: TabUpdatedListener | undefined;

      const makeTab = (id: number, url: string): chrome.tabs.Tab =>
        ({
          id,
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
          url,
        }) as chrome.tabs.Tab;

      const localMap = new Map<string, unknown>();
      const sessionMap = new Map<string, unknown>();
      const grantedOrigins = new Set<string>(["https://example.com/*"]);
      const tabs = new Map<number, chrome.tabs.Tab>([
        [5, makeTab(5, "https://example.com/form")],
        [6, makeTab(6, "https://second.example/form")],
      ]);
      let activeTabIdInWindow = 5;

      let delayNextGetAll = false;
      let releaseDelayedGetAll: (() => void) | undefined;
      let notifyDelayedGetAllStarted: (() => void) | undefined;
      const delayedGetAllStarted = new Promise<void>((resolve) => {
        notifyDelayedGetAllStarted = resolve;
      });

      let delayNextSessionSet = false;
      let releaseDelayedSessionSet: (() => void) | undefined;

      let delayNextLocalSet = false;
      let releaseDelayedLocalSet: (() => void) | undefined;

      (globalThis as { chrome?: unknown }).chrome = {
        runtime: {
          id: "ext-id-1",
          getManifest: () => mockManifest,
          onMessage: {
            addListener: (listener: MessageListener) => {
              onMessageListener = listener;
            },
          },
          onInstalled: {
            addListener: (listener: VoidListener) => {
              onInstalledListener = listener;
            },
          },
        },
        storage: {
          local: {
            setAccessLevel: vi.fn().mockResolvedValue(undefined),
            getKeys: () => Promise.resolve([...localMap.keys()]),
            get: (keys: string | string[]) => Promise.resolve(Object.fromEntries(
              [keys].flat().map((key) => [key, localMap.get(key)]),
            )),
            set: (items: Record<string, unknown>) => {
              for (const [k, v] of Object.entries(items)) {
                localMap.set(k, v);
              }
              return Promise.resolve();
            },
          },
          session: {
            setAccessLevel: vi.fn().mockResolvedValue(undefined),
            get: (keys: string | string[]) => Promise.resolve(Object.fromEntries(
              [keys].flat().map(key => [key, sessionMap.get(key)]),
            )),
            set: async (items: Record<string, unknown>) => {
              if (delayNextLocalSet) {
                delayNextLocalSet = false;
                await new Promise<void>((resolve) => {
                  releaseDelayedLocalSet = resolve;
                });
              }
              if (delayNextSessionSet) {
                delayNextSessionSet = false;
                await new Promise<void>((resolve) => {
                  releaseDelayedSessionSet = resolve;
                });
              }
              for (const [k, v] of Object.entries(items)) {
                sessionMap.set(k, v);
              }
            },
          },
        },
        permissions: {
          getAll: () => {
            const snapshot = [...grantedOrigins];
            if (delayNextGetAll) {
              delayNextGetAll = false;
              return new Promise((resolve) => {
                releaseDelayedGetAll = () => {
                  resolve({ origins: snapshot });
                };
                notifyDelayedGetAllStarted?.();
              });
            }
            return Promise.resolve({ origins: snapshot });
          },
          contains: (query: chrome.permissions.Permissions) =>
            Promise.resolve(
              (query.origins ?? []).every((o) => grantedOrigins.has(o)),
            ),
          remove: () => Promise.resolve(true),
          onAdded: {
            addListener: (listener: VoidListener) => {
              permissionsAddedListener = listener;
            },
          },
          onRemoved: {
            addListener: (listener: VoidListener) => {
              permissionsRemovedListener = listener;
            },
          },
        },
        tabs: {
          get: (tabId: number) => {
            const found = tabs.get(tabId);
            return found
              ? Promise.resolve(found)
              : Promise.reject(new Error("Missing tab"));
          },
          query: () => {
            const active = tabs.get(activeTabIdInWindow);
            return Promise.resolve(active ? [active] : []);
          },
          onRemoved: {
            addListener: (listener: TabRemovedListener) => {
              tabRemovedListener = listener;
            },
          },
          onUpdated: {
            addListener: (listener: TabUpdatedListener) => {
              tabUpdatedListener = listener;
            },
          },
        },
      };

      registerServiceWorkerListeners();
      expect(getSharedRuntimeDepsForTesting()).toBeUndefined();

      const uiSender: chrome.runtime.MessageSender = {
        id: "ext-id-1",
        origin: "chrome-extension://ext-id-1",
        url: "chrome-extension://ext-id-1/popup.html",
      };

      const sendMsg = (
        msg: unknown,
        sender: chrome.runtime.MessageSender = uiSender,
      ) =>
        new Promise<unknown>((resolve) => {
          onMessageListener?.(msg, sender, (res) => {
            resolve(res);
          });
        });

      // 1-3: Delayed permissions.onAdded followed concurrently by faster permissions.onRemoved
      grantedOrigins.add("https://stale.example/*");
      delayNextGetAll = true;
      permissionsAddedListener?.();
      const firstDeps = getSharedRuntimeDepsForTesting();
      expect(firstDeps).toBeDefined();
      await delayedGetAllStarted;

      grantedOrigins.delete("https://stale.example/*");
      permissionsRemovedListener?.();
      expect(getSharedRuntimeDepsForTesting()).toBe(firstDeps);
      releaseDelayedGetAll?.();

      await vi.waitFor(() => {
        expect(sessionMap.get("pss_m1_state_v1")).toMatchObject({
          authorizedOrigins: ["https://example.com"],
        });
      });

      // 4: Concurrent ACTIVATE_TAB_MONITORING (tab 6) + tabs.onUpdated (tab 5 loading)
      await sendMsg({ type: "ACTIVATE_TAB_MONITORING", tabId: 5 });
      expect(getSharedRuntimeDepsForTesting()).toBe(firstDeps);
      activeTabIdInWindow = 6;
      delayNextSessionSet = true;
      const tab6Activate = sendMsg({
        type: "ACTIVATE_TAB_MONITORING",
        tabId: 6,
      });
      tabUpdatedListener?.(5, { status: "loading" });
      await vi.waitFor(() => {
        expect(releaseDelayedSessionSet).toBeDefined();
      });
      releaseDelayedSessionSet?.();
      await tab6Activate;

      expect(sessionMap.get("pss_m1_session_v1")).toEqual({
        activeTabs: [{ tabId: 6, pageOrigin: "https://second.example" }],
        readyTabs: [],
        readyNetworkFrames: [],
      });

      // 5: Concurrent runtime RECORD_FIELD_INTERACTIONS share local store queue
      const now = Date.now();
      const tab5 = tabs.get(5);
      if (!tab5) {
        throw new Error("Missing tab 5");
      }
      const contentSender: chrome.runtime.MessageSender = {
        id: "ext-id-1",
        tab: tab5,
        origin: "https://example.com",
        frameId: 0,
      };
      const makeBatch = (id: string, seq: number) => ({
        type: "RECORD_FIELD_INTERACTIONS",
        interactions: [
          {
            eventId: id,
            fieldId: "f_1",
            controlKind: "input",
            fieldType: "email",
            sensitivityHint: "email",
            eventType: "input",
            inShadowDom: false,
            timestamp: now + seq,
            sequence: seq,
          },
        ],
      });

      delayNextLocalSet = true;
      const rec1 = sendMsg(makeBatch("evt_conc_0001", 1), contentSender);
      const rec2 = sendMsg(makeBatch("evt_conc_0002", 2), contentSender);
      await vi.waitFor(() => {
        expect(releaseDelayedLocalSet).toBeDefined();
      });
      releaseDelayedLocalSet?.();
      await Promise.all([rec1, rec2]);

      const persistedBeforeRestart = sessionMap.get("pss_m1_state_v1") as {
        events: Array<{ eventId: string }>;
      };
      expect(persistedBeforeRestart.events.map((e) => e.eventId)).toEqual([
        "evt_conc_0001",
        "evt_conc_0002",
      ]);

      // 6: Verify onInstalled and tabRemoved reuse the exact same singleton instance
      onInstalledListener?.();
      tabRemovedListener?.(6);
      await vi.waitFor(() => {
        expect(sessionMap.get("pss_m1_session_v1")).toEqual({
          activeTabs: [],
          readyTabs: [],
          readyNetworkFrames: [],
        });
      });
      expect(getSharedRuntimeDepsForTesting()).toBe(firstDeps);

      // 7-8: Reset clears singleton + guard; cold restart creates new instance and recovers Chrome storage
      await sendMsg({ type: "ACTIVATE_TAB_MONITORING", tabId: 6 });
      resetServiceWorkerListenersForTesting();
      expect(getSharedRuntimeDepsForTesting()).toBeUndefined();
      registerServiceWorkerListeners();

      const recoveredSummary = await sendMsg({
        type: "GET_MONITORING_STATE",
        tabId: 6,
      });
      expect(recoveredSummary).toMatchObject({
        ok: true,
        kind: "MONITORING_STATE",
        summary: {
          status: "unavailable",
          siteAccessMode: "active_tab_temporary",
          currentOrigin: "https://second.example",
          totalEventCount: 2,
          authorizedOrigins: ["https://example.com"],
        },
      });
      const restartedDeps = getSharedRuntimeDepsForTesting();
      expect(restartedDeps).toBeDefined();
      expect(restartedDeps).not.toBe(firstDeps);
    });
  });
});
