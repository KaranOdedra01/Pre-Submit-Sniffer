import { getChromeRuntime } from "../shared/chrome-runtime.js";
import {
  normalizeContentInteractionsFromSender,
  resolveSenderOriginUrl,
} from "../shared/field-event-normalizer.js";
import type {
  ExtensionErrorResponse,
  ExtensionRuntimeResponse,
  ExtensionStatusSnapshot,
  ExtensionToContentMessage,
  MonitoringRuntimeRequest,
  MonitoringRuntimeResponse,
  MonitoringStateSummary,
  PersistedMonitoringState,
} from "../shared/types.js";
import {
  isExtensionRuntimeRequest,
  isMonitoringRuntimeRequest,
} from "../shared/validation.js";
import {
  ChromeStorageMonitoringStore,
  getChromeLocalStorageAdapter,
  type MonitoringRepository,
} from "../storage/monitoring-store.js";
import {
  ChromeSessionMonitoringStore,
  getChromeSessionStorageAdapter,
  type SessionMonitoringRepository,
} from "../storage/session-store.js";
import {
  PermissionsManager,
  getChromePermissionsAdapter,
  isMonitorableOrigin,
  resolveSiteAccessAndStatus,
  toMonitorablePageOrigin,
} from "./permissions.js";
import {
  ScriptRegistry,
  getChromeScriptingAdapter,
} from "./script-registry.js";

const serviceWorkerStartedAt = Date.now();
let listenersRegistered = false;
let sharedRuntimeDeps: MonitoringServiceDeps | undefined;

export interface TabLookupAdapter {
  get(tabId: number): Promise<chrome.tabs.Tab>;
  query(queryInfo: chrome.tabs.QueryInfo): Promise<chrome.tabs.Tab[]>;
  sendMessage?: (
    tabId: number,
    message: ExtensionToContentMessage,
  ) => Promise<unknown>;
}

export interface MonitoringServiceDeps {
  readonly runtimeId: string | undefined;
  readonly monitoringStore: MonitoringRepository;
  readonly sessionStore: SessionMonitoringRepository;
  readonly permissionsManager: PermissionsManager;
  readonly tabs: TabLookupAdapter;
  readonly scriptRegistry?: ScriptRegistry;
  readonly hasMonitoringCapability?: boolean;
  readonly now?: () => number;
}

export function resetServiceWorkerListenersForTesting(): void {
  listenersRegistered = false;
  sharedRuntimeDeps = undefined;
}

export function getSharedRuntimeDepsForTesting():
  | MonitoringServiceDeps
  | undefined {
  return sharedRuntimeDeps;
}

export function createStatusSnapshot(
  manifest: Pick<chrome.runtime.Manifest, "name" | "version" | "permissions">,
  startedAt: number = serviceWorkerStartedAt,
): ExtensionStatusSnapshot {
  return {
    ok: true,
    extensionName: manifest.name,
    extensionVersion: manifest.version,
    milestone: "M0",
    monitoringActive: false,
    serviceWorkerStartedAt: startedAt,
    permissionsDeclared: manifest.permissions ?? [],
  };
}

export function handleRuntimeMessage(
  message: unknown,
  sender: chrome.runtime.MessageSender,
  runtimeId: string | undefined,
  manifest: Pick<chrome.runtime.Manifest, "name" | "version" | "permissions">,
  startedAt: number = serviceWorkerStartedAt,
): ExtensionRuntimeResponse {
  if (runtimeId !== undefined && sender.id !== runtimeId) {
    return {
      ok: false,
      errorCode: "INVALID_REQUEST",
      message: "Rejected message from an untrusted sender.",
    };
  }

  if (!isExtensionRuntimeRequest(message)) {
    return {
      ok: false,
      errorCode: "INVALID_REQUEST",
      message: "Unsupported or malformed runtime request.",
    };
  }

  return createStatusSnapshot(manifest, startedAt);
}

/**
 * Verifies that a runtime message originated from an extension UI page
 * (popup or extension tab) rather than a web page content script.
 */
export function isExtensionUiSender(
  sender: chrome.runtime.MessageSender,
  runtimeId: string | undefined,
): boolean {
  if (
    typeof runtimeId !== "string" ||
    runtimeId.length === 0 ||
    sender.id !== runtimeId
  ) {
    return false;
  }
  if (sender.tab?.incognito === true) {
    return false;
  }

  const expectedOrigin = `chrome-extension://${runtimeId}`;
  const expectedUrlPrefix = `${expectedOrigin}/`;
  const senderOrigin = sender.origin;
  const senderUrl = sender.url;

  if (typeof senderOrigin === "string" && senderOrigin !== expectedOrigin) {
    return false;
  }
  if (typeof senderUrl === "string" && !senderUrl.startsWith(expectedUrlPrefix)) {
    return false;
  }

  if (sender.tab === undefined) {
    return typeof senderOrigin === "string" || typeof senderUrl === "string";
  }

  return typeof senderUrl === "string";
}

function invalidRequest(message: string): ExtensionErrorResponse {
  return {
    ok: false,
    errorCode: "INVALID_REQUEST",
    message,
  };
}

async function buildMonitoringStateSummary(
  state: PersistedMonitoringState,
  deps: MonitoringServiceDeps,
  requestedOrigin?: string,
  requestedTabId?: number,
): Promise<MonitoringStateSummary> {
  let tab: chrome.tabs.Tab | undefined;
  if (requestedTabId !== undefined) {
    try {
      tab = await deps.tabs.get(requestedTabId);
    } catch {
      tab = undefined;
    }
  }

  const isIncognito = tab?.incognito === true;

  let currentOrigin: string | null = null;
  if (!isIncognito) {
    if (requestedTabId !== undefined) {
      currentOrigin =
        tab?.url !== undefined ? toMonitorablePageOrigin(tab.url) : null;
    } else if (
      requestedOrigin !== undefined &&
      isMonitorableOrigin(requestedOrigin)
    ) {
      currentOrigin = requestedOrigin;
    }
  }

  const hasTempTab =
    !isIncognito &&
    tab !== undefined &&
    requestedTabId !== undefined &&
    currentOrigin !== null
      ? await deps.sessionStore.hasActiveTab(requestedTabId, currentOrigin)
      : false;
  const hasPersistent =
    !isIncognito && currentOrigin !== null
      ? await deps.permissionsManager.hasOriginPermission(currentOrigin)
      : false;
  const isPersistentScriptRegistered =
    !isIncognito &&
    currentOrigin !== null &&
    hasPersistent &&
    deps.scriptRegistry !== undefined
      ? await deps.scriptRegistry.isOriginRegistered(currentOrigin)
      : false;
  const isTabScriptReady =
    !isIncognito &&
    tab !== undefined &&
    requestedTabId !== undefined &&
    currentOrigin !== null
      ? await deps.sessionStore.hasReadyTab(requestedTabId, currentOrigin)
      : false;

  const hasCapability =
    deps.hasMonitoringCapability ?? deps.scriptRegistry !== undefined;

  const { siteAccessMode, status } = resolveSiteAccessAndStatus({
    isIncognito,
    currentOrigin,
    globalEnabled: state.globalEnabled,
    pausedOrigins: state.pausedOrigins,
    hasPersistentOriginPermission: hasPersistent,
    hasTemporaryTabAccess: hasTempTab,
    hasMonitoringCapability: hasCapability,
    isPersistentScriptRegistered,
    isTabScriptReady,
  });

  const originEvents =
    currentOrigin !== null
      ? state.events.filter((event) => event.pageOrigin === currentOrigin)
      : [];
  const latestOriginEvent =
    originEvents.length > 0
      ? (originEvents[originEvents.length - 1] ?? null)
      : null;

  return {
    globalEnabled: state.globalEnabled,
    status,
    siteAccessMode,
    currentOrigin,
    totalEventCount: state.events.length,
    originEventCount: originEvents.length,
    droppedEventCount: state.droppedEventCount,
    latestOriginEvent,
    pausedOrigins: state.pausedOrigins,
    authorizedOrigins: state.authorizedOrigins,
  };
}

async function stopReadyTabs(
  deps: MonitoringServiceDeps,
  filterOrigin?: string,
): Promise<void> {
  const sessionState = await deps.sessionStore.getState();
  const targets =
    filterOrigin === undefined
      ? sessionState.readyTabs
      : sessionState.readyTabs.filter(
          (entry) => entry.pageOrigin === filterOrigin,
        );

  for (const entry of targets) {
    if (deps.tabs.sendMessage !== undefined) {
      await deps.tabs
        .sendMessage(entry.tabId, { type: "STOP_FIELD_MONITORING" })
        .catch(() => undefined);
    }
    await deps.sessionStore.removeReadyTab(entry.tabId);
  }
}

async function restartEligibleTabsAfterUnpause(
  deps: MonitoringServiceDeps,
  state: PersistedMonitoringState,
  filterOrigin?: string,
): Promise<void> {
  if (!state.globalEnabled || deps.scriptRegistry === undefined) {
    return;
  }

  let openTabs: chrome.tabs.Tab[];
  try {
    openTabs = await deps.tabs.query({});
  } catch {
    return;
  }

  for (const tab of openTabs) {
    const tabId = tab.id;
    if (
      typeof tabId !== "number" ||
      !Number.isInteger(tabId) ||
      tabId < 0 ||
      tab.incognito
    ) {
      continue;
    }

    const origin =
      tab.url !== undefined ? toMonitorablePageOrigin(tab.url) : null;
    if (origin === null) {
      continue;
    }
    if (filterOrigin !== undefined && origin !== filterOrigin) {
      continue;
    }
    if (state.pausedOrigins.includes(origin)) {
      continue;
    }

    const hasTempTab = await deps.sessionStore.hasActiveTab(tabId, origin);
    const hasPersistent = await deps.permissionsManager.hasOriginPermission(origin);
    if (!hasTempTab && !hasPersistent) {
      continue;
    }

    const alreadyReady = await deps.sessionStore.hasReadyTab(tabId, origin);
    if (alreadyReady) {
      continue;
    }

    await deps.scriptRegistry.injectMonitor(tabId, {
      allFrames: hasPersistent,
    });
  }
}

async function authorizeContentSender(
  sender: chrome.runtime.MessageSender,
  deps: MonitoringServiceDeps,
  now: number,
): Promise<
  | {
      readonly ok: true;
      readonly tabId: number;
      readonly pageOrigin: string;
    }
  | {
      readonly ok: false;
      readonly error: ExtensionErrorResponse;
    }
> {
  if (sender.tab?.incognito === true) {
    return {
      ok: false,
      error: invalidRequest("Incognito monitoring is disabled."),
    };
  }

  const tabId = sender.tab?.id;
  if (typeof tabId !== "number" || !Number.isInteger(tabId) || tabId < 0) {
    return {
      ok: false,
      error: invalidRequest("Sender tab ID is missing or invalid."),
    };
  }

  const pageOrigin = toMonitorablePageOrigin(resolveSenderOriginUrl(sender));
  if (pageOrigin === null) {
    return {
      ok: false,
      error: invalidRequest("Monitoring is unavailable for this origin."),
    };
  }

  const state = await deps.monitoringStore.getState(now);
  if (!state.globalEnabled) {
    return {
      ok: false,
      error: invalidRequest("Monitoring is paused globally."),
    };
  }
  if (state.pausedOrigins.includes(pageOrigin)) {
    return {
      ok: false,
      error: invalidRequest("Monitoring is paused for this origin."),
    };
  }

  const hasTempTab = await deps.sessionStore.hasActiveTab(tabId, pageOrigin);
  const hasPersistent =
    await deps.permissionsManager.hasOriginPermission(pageOrigin);
  if (!hasTempTab && !hasPersistent) {
    return {
      ok: false,
      error: invalidRequest(
        "Monitoring is not authorized for this tab or origin.",
      ),
    };
  }

  return { ok: true, tabId, pageOrigin };
}

async function handleRecordFieldInteractions(
  request: Extract<
    MonitoringRuntimeRequest,
    { readonly type: "RECORD_FIELD_INTERACTIONS" }
  >,
  sender: chrome.runtime.MessageSender,
  deps: MonitoringServiceDeps,
  now: number,
): Promise<MonitoringRuntimeResponse> {
  const normalized = normalizeContentInteractionsFromSender(
    request,
    sender,
    now,
  );
  if (!normalized.ok) {
    return invalidRequest(normalized.message);
  }

  const firstEvent = normalized.events[0];
  if (!firstEvent) {
    return invalidRequest("Empty field interaction batch.");
  }

  const { tabId, pageOrigin } = firstEvent;
  if (!isMonitorableOrigin(pageOrigin)) {
    return invalidRequest("Monitoring is unavailable for this origin.");
  }

  const state = await deps.monitoringStore.getState(now);
  if (!state.globalEnabled) {
    return invalidRequest("Monitoring is paused globally.");
  }
  if (state.pausedOrigins.includes(pageOrigin)) {
    return invalidRequest("Monitoring is paused for this origin.");
  }

  const hasTempTab = await deps.sessionStore.hasActiveTab(tabId, pageOrigin);
  const hasPersistent =
    await deps.permissionsManager.hasOriginPermission(pageOrigin);
  if (!hasTempTab && !hasPersistent) {
    return invalidRequest(
      "Monitoring is not authorized for this tab or origin.",
    );
  }

  const result = await deps.monitoringStore.appendEvents(normalized.events, now);
  return {
    ok: true,
    kind: "EVENTS_RECORDED",
    recordedCount: result.recordedCount,
    deduplicatedCount: result.deduplicatedCount,
  };
}

async function handleFieldMonitorReady(
  sender: chrome.runtime.MessageSender,
  deps: MonitoringServiceDeps,
  now: number,
): Promise<MonitoringRuntimeResponse> {
  const rawTabId = sender.tab?.id;
  const initialCleanupEpoch =
    typeof rawTabId === "number" &&
    Number.isInteger(rawTabId) &&
    rawTabId >= 0 &&
    deps.sessionStore.getTabCleanupEpoch !== undefined
      ? deps.sessionStore.getTabCleanupEpoch(rawTabId)
      : undefined;

  const auth = await authorizeContentSender(sender, deps, now);
  if (!auth.ok) {
    return auth.error;
  }

  // Revalidate that the tab still exists on the same non-incognito origin.
  let liveTab: chrome.tabs.Tab;
  try {
    liveTab = await deps.tabs.get(auth.tabId);
  } catch {
    return invalidRequest("Target tab is no longer available.");
  }

  const liveOrigin =
    !liveTab.incognito && liveTab.url !== undefined
      ? toMonitorablePageOrigin(liveTab.url)
      : null;
  if (liveOrigin !== auth.pageOrigin) {
    return invalidRequest("Target tab navigated or changed origin.");
  }

  // Revalidate current global/origin pause state and persistent permission after yields.
  const latestState = await deps.monitoringStore.getState(now);
  if (!latestState.globalEnabled) {
    return invalidRequest("Monitoring is paused globally.");
  }
  if (latestState.pausedOrigins.includes(auth.pageOrigin)) {
    return invalidRequest("Monitoring is paused for this origin.");
  }

  const hasPersistentNow =
    await deps.permissionsManager.hasOriginPermission(auth.pageOrigin);

  const readyResult = await deps.sessionStore.addReadyTabIfAuthorized({
    tabId: auth.tabId,
    pageOrigin: auth.pageOrigin,
    hasPersistentAuth: hasPersistentNow,
    ...(initialCleanupEpoch !== undefined
      ? { expectedCleanupEpoch: initialCleanupEpoch }
      : {}),
  });
  if (!readyResult.added) {
    return invalidRequest(
      "Monitoring readiness could not be confirmed after tab/authorization changes.",
    );
  }

  return { ok: true, kind: "MONITOR_READY_RECORDED" };
}

async function handleFieldMonitorStopped(
  sender: chrome.runtime.MessageSender,
  deps: MonitoringServiceDeps,
): Promise<MonitoringRuntimeResponse> {
  if (sender.tab?.incognito === true) {
    return invalidRequest("Incognito monitoring is disabled.");
  }

  const tabId = sender.tab?.id;
  if (typeof tabId !== "number" || !Number.isInteger(tabId) || tabId < 0) {
    return invalidRequest("Sender tab ID is missing or invalid.");
  }

  const pageOrigin = toMonitorablePageOrigin(resolveSenderOriginUrl(sender));
  if (pageOrigin === null) {
    return invalidRequest("Monitoring is unavailable for this origin.");
  }

  if (deps.sessionStore.removeReadyTabForOrigin !== undefined) {
    await deps.sessionStore.removeReadyTabForOrigin(tabId, pageOrigin);
  } else {
    const state = await deps.sessionStore.getState();
    const matchesOrigin = state.readyTabs.some(
      (entry) => entry.tabId === tabId && entry.pageOrigin === pageOrigin,
    );
    if (matchesOrigin) {
      await deps.sessionStore.removeReadyTab(tabId);
    }
  }

  return { ok: true, kind: "MONITOR_STOPPED_RECORDED" };
}

export async function handleMonitoringMessage(
  message: unknown,
  sender: chrome.runtime.MessageSender,
  deps: MonitoringServiceDeps,
): Promise<MonitoringRuntimeResponse> {
  if (deps.runtimeId !== undefined && sender.id !== deps.runtimeId) {
    return invalidRequest("Rejected message from an untrusted sender.");
  }

  if (!isMonitoringRuntimeRequest(message)) {
    return invalidRequest("Unsupported or malformed runtime request.");
  }

  const now = (deps.now ?? Date.now)();

  if (message.type === "RECORD_FIELD_INTERACTIONS") {
    return handleRecordFieldInteractions(message, sender, deps, now);
  }

  if (message.type === "FIELD_MONITOR_READY") {
    return handleFieldMonitorReady(sender, deps, now);
  }

  if (message.type === "FIELD_MONITOR_STOPPED") {
    return handleFieldMonitorStopped(sender, deps);
  }

  if (message.type === "RECORD_MONITORING_LIMITATION") {
    const auth = await authorizeContentSender(sender, deps, now);
    if (!auth.ok) {
      return auth.error;
    }
    const result = await deps.monitoringStore.recordLimitation(
      {
        limitationId: message.limitationId,
        droppedCount: message.droppedCount,
        clientTimestamp: message.timestamp,
      },
      now,
    );
    if (!result.ok) {
      return {
        ok: false,
        errorCode: result.errorCode,
        message: result.message,
      };
    }
    return {
      ok: true,
      kind: "LIMITATION_RECORDED",
      applied: result.applied,
      totalDroppedEventCount: result.totalDroppedEventCount,
    };
  }

  if (!isExtensionUiSender(sender, deps.runtimeId)) {
    return invalidRequest(
      "Control requests are restricted to extension UI contexts.",
    );
  }

  switch (message.type) {
    case "GET_MONITORING_STATE": {
      const state = await deps.monitoringStore.getState(now);
      const summary = await buildMonitoringStateSummary(
        state,
        deps,
        message.pageOrigin,
        message.tabId,
      );
      return { ok: true, kind: "MONITORING_STATE", summary };
    }
    case "SET_GLOBAL_MONITORING": {
      const state = await deps.monitoringStore.setGlobalEnabled(
        message.enabled,
        now,
      );
      if (!message.enabled) {
        await stopReadyTabs(deps);
      } else {
        await restartEligibleTabsAfterUnpause(deps, state);
      }
      const summary = await buildMonitoringStateSummary(state, deps);
      return { ok: true, kind: "MONITORING_STATE", summary };
    }
    case "SET_ORIGIN_PAUSED": {
      if (!isMonitorableOrigin(message.pageOrigin)) {
        return invalidRequest("Monitoring is unavailable for this origin.");
      }
      const state = await deps.monitoringStore.setOriginPaused(
        message.pageOrigin,
        message.paused,
        now,
      );
      if (message.paused) {
        await stopReadyTabs(deps, message.pageOrigin);
      } else if (state.globalEnabled) {
        await restartEligibleTabsAfterUnpause(deps, state, message.pageOrigin);
      }
      const summary = await buildMonitoringStateSummary(
        state,
        deps,
        message.pageOrigin,
      );
      return { ok: true, kind: "MONITORING_STATE", summary };
    }
    case "CLEAR_MONITORING_HISTORY": {
      if (message.scope === "all") {
        const result = await deps.monitoringStore.clearAllHistory(now);
        return {
          ok: true,
          kind: "HISTORY_CLEARED",
          removedCount: result.removedCount,
        };
      }
      const targetOrigin = message.pageOrigin;
      if (targetOrigin === undefined || !isMonitorableOrigin(targetOrigin)) {
        return invalidRequest("Invalid normalized pageOrigin.");
      }
      const result = await deps.monitoringStore.clearOriginHistory(
        targetOrigin,
        now,
      );
      return {
        ok: true,
        kind: "HISTORY_CLEARED",
        removedCount: result.removedCount,
      };
    }
    case "ACTIVATE_TAB_MONITORING": {
      let tab: chrome.tabs.Tab;
      try {
        tab = await deps.tabs.get(message.tabId);
      } catch {
        return invalidRequest("Target tab is unavailable.");
      }

      if (!tab.active) {
        return invalidRequest("Target tab is not active.");
      }

      let activeTabsInWindow: chrome.tabs.Tab[];
      try {
        activeTabsInWindow = await deps.tabs.query({
          active: true,
          lastFocusedWindow: true,
        });
      } catch {
        return invalidRequest("Unable to verify active tab in window.");
      }

      if (
        !activeTabsInWindow.some((activeTab) => activeTab.id === message.tabId)
      ) {
        return invalidRequest(
          "Target tab is not the active tab in the current window.",
        );
      }

      if (tab.incognito) {
        return invalidRequest("Incognito monitoring is disabled.");
      }

      const pageOrigin = toMonitorablePageOrigin(tab.url ?? "");
      if (pageOrigin === null) {
        return invalidRequest(
          "Active tab uses a restricted or unsupported URL.",
        );
      }

      await deps.sessionStore.addActiveTab(message.tabId, pageOrigin);

      if (deps.scriptRegistry !== undefined) {
        const injected = await deps.scriptRegistry.injectActiveTabMonitor(
          message.tabId,
        );
        if (!injected) {
          await deps.sessionStore.removeTab(message.tabId);
          return {
            ok: false,
            errorCode: "INTERNAL_ERROR",
            message:
              "Unable to inject field monitoring script into the active tab.",
          };
        }

        let postTab: chrome.tabs.Tab | undefined;
        try {
          postTab = await deps.tabs.get(message.tabId);
        } catch {
          postTab = undefined;
        }

        const postOrigin =
          postTab !== undefined &&
          !postTab.incognito &&
          postTab.url !== undefined
            ? toMonitorablePageOrigin(postTab.url)
            : null;
        const stillAuthorized =
          postOrigin === pageOrigin &&
          (await deps.sessionStore.hasActiveTab(message.tabId, pageOrigin));

        if (!stillAuthorized) {
          await deps.sessionStore.removeTab(message.tabId);
          if (postTab !== undefined && deps.tabs.sendMessage !== undefined) {
            await deps.tabs
              .sendMessage(message.tabId, { type: "STOP_FIELD_MONITORING" })
              .catch(() => undefined);
          }
          return invalidRequest(
            "Target tab navigated or closed during activation.",
          );
        }
      }

      return {
        ok: true,
        kind: "TAB_ACTIVATED",
        tabId: message.tabId,
        pageOrigin,
        siteAccessMode: "active_tab_temporary",
      };
    }
    case "SYNC_ORIGIN_PERMISSIONS": {
      const authorizedOrigins =
        await deps.permissionsManager.syncAuthorizedOriginsFromChrome(now);
      await reconcileRevokedReadyTabs(deps, authorizedOrigins);
      return {
        ok: true,
        kind: "PERMISSIONS_SYNCED",
        authorizedOrigins,
      };
    }
  }
}

async function reconcileRevokedReadyTabs(
  deps: MonitoringServiceDeps,
  authorizedOrigins: readonly string[],
): Promise<void> {
  const sessionState = await deps.sessionStore.getState();
  for (const entry of sessionState.readyTabs) {
    const hasTemp = sessionState.activeTabs.some(
      (active) =>
        active.tabId === entry.tabId && active.pageOrigin === entry.pageOrigin,
    );
    const hasPersistent = authorizedOrigins.includes(entry.pageOrigin);
    if (!hasTemp && !hasPersistent) {
      if (deps.tabs.sendMessage !== undefined) {
        await deps.tabs
          .sendMessage(entry.tabId, { type: "STOP_FIELD_MONITORING" })
          .catch(() => undefined);
      }
      await deps.sessionStore.removeReadyTab(entry.tabId);
    }
  }
}

async function syncAndReconcilePermissions(
  deps: MonitoringServiceDeps,
): Promise<void> {
  const authorizedOrigins =
    await deps.permissionsManager.syncAuthorizedOriginsFromChrome();
  await reconcileRevokedReadyTabs(deps, authorizedOrigins);
}

export async function handleExtensionInstalled(
  deps: Pick<MonitoringServiceDeps, "monitoringStore" | "permissionsManager">,
  now: number = Date.now(),
): Promise<void> {
  await deps.monitoringStore.getState(now);
  await deps.permissionsManager.syncAuthorizedOriginsFromChrome(now);
}

export async function handleTabRemovedCleanup(
  tabId: number,
  sessionStore: SessionMonitoringRepository,
): Promise<void> {
  await sessionStore.removeTab(tabId);
}

export async function handleTabUpdatedCleanup(
  tabId: number,
  changeInfo: chrome.tabs.TabChangeInfo,
  sessionStore: SessionMonitoringRepository,
): Promise<void> {
  if (changeInfo.status === "loading") {
    await sessionStore.removeTab(tabId);
    return;
  }

  if (changeInfo.url !== undefined) {
    const nextOrigin = toMonitorablePageOrigin(changeInfo.url);
    if (nextOrigin === null) {
      await sessionStore.removeTab(tabId);
      return;
    }
    await sessionStore.reconcileUrlOrigin(tabId, nextOrigin);
  }
}

function createRuntimeDeps(): MonitoringServiceDeps | undefined {
  const globalWithChrome = globalThis as {
    readonly chrome?: Partial<typeof chrome>;
  };
  const chromeApi = globalWithChrome.chrome;
  const runtime = getChromeRuntime();
  const localAdapter = getChromeLocalStorageAdapter();
  const sessionAdapter = getChromeSessionStorageAdapter();
  const permissionsAdapter = getChromePermissionsAdapter();
  const scriptingAdapter = getChromeScriptingAdapter();
  const tabsApi = chromeApi?.tabs;

  if (
    !chromeApi ||
    !runtime ||
    !localAdapter ||
    !sessionAdapter ||
    !permissionsAdapter ||
    !tabsApi
  ) {
    return undefined;
  }

  const monitoringStore = new ChromeStorageMonitoringStore(localAdapter);
  const sessionStore = new ChromeSessionMonitoringStore(sessionAdapter);
  const scriptRegistry =
    scriptingAdapter !== undefined
      ? new ScriptRegistry(scriptingAdapter)
      : undefined;
  const permissionsManager = new PermissionsManager(
    permissionsAdapter,
    monitoringStore,
    scriptRegistry,
  );

  const baseDeps: MonitoringServiceDeps = {
    runtimeId: runtime.id,
    monitoringStore,
    sessionStore,
    permissionsManager,
    tabs: {
      get: (tabId: number) => tabsApi.get(tabId),
      query: (queryInfo: chrome.tabs.QueryInfo) => tabsApi.query(queryInfo),
      sendMessage: (tabId: number, msg: ExtensionToContentMessage) =>
        tabsApi.sendMessage(tabId, msg),
    },
    hasMonitoringCapability: scriptRegistry !== undefined,
  };

  if (scriptRegistry !== undefined) {
    return {
      ...baseDeps,
      scriptRegistry,
    };
  }

  return baseDeps;
}

function getOrCreateRuntimeDeps(): MonitoringServiceDeps | undefined {
  if (sharedRuntimeDeps !== undefined) {
    return sharedRuntimeDeps;
  }
  const deps = createRuntimeDeps();
  if (deps !== undefined) {
    sharedRuntimeDeps = deps;
  }
  return deps;
}

export function registerServiceWorkerListeners(): void {
  const runtime = getChromeRuntime();
  if (!runtime || listenersRegistered) {
    return;
  }
  listenersRegistered = true;

  runtime.onMessage.addListener(
    (
      message: unknown,
      sender: chrome.runtime.MessageSender,
      sendResponse: (
        response: ExtensionRuntimeResponse | MonitoringRuntimeResponse,
      ) => void,
    ) => {
      if (sender.id !== runtime.id) {
        sendResponse(
          invalidRequest("Rejected message from an untrusted sender."),
        );
        return false;
      }

      if (isExtensionRuntimeRequest(message)) {
        try {
          const manifest = runtime.getManifest();
          const response = handleRuntimeMessage(
            message,
            sender,
            runtime.id,
            manifest,
          );
          sendResponse(response);
        } catch {
          sendResponse({
            ok: false,
            errorCode: "INTERNAL_ERROR",
            message: "Failed to gather extension status.",
          });
        }
        return false;
      }

      if (isMonitoringRuntimeRequest(message)) {
        const deps = getOrCreateRuntimeDeps();
        if (!deps) {
          sendResponse({
            ok: false,
            errorCode: "INTERNAL_ERROR",
            message: "Extension storage or permission APIs are unavailable.",
          });
          return false;
        }

        void handleMonitoringMessage(message, sender, deps)
          .then((response) => {
            sendResponse(response);
          })
          .catch(() => {
            sendResponse({
              ok: false,
              errorCode: "INTERNAL_ERROR",
              message: "Failed to process monitoring request.",
            });
          });
        return true;
      }

      sendResponse(invalidRequest("Unsupported or malformed runtime request."));
      return false;
    },
  );

  const globalWithChrome = globalThis as {
    readonly chrome?: Partial<typeof chrome>;
  };
  const chromeApi = globalWithChrome.chrome;
  if (!chromeApi) {
    return;
  }

  const runtimePartial = runtime as Partial<typeof chrome.runtime>;
  runtimePartial.onInstalled?.addListener(() => {
    const deps = getOrCreateRuntimeDeps();
    if (deps) {
      void handleExtensionInstalled(deps).catch(() => undefined);
    }
  });

  chromeApi.permissions?.onAdded.addListener(() => {
    const deps = getOrCreateRuntimeDeps();
    if (deps) {
      void syncAndReconcilePermissions(deps).catch(() => undefined);
    }
  });

  chromeApi.permissions?.onRemoved.addListener(() => {
    const deps = getOrCreateRuntimeDeps();
    if (deps) {
      void syncAndReconcilePermissions(deps).catch(() => undefined);
    }
  });

  chromeApi.tabs?.onRemoved.addListener((tabId: number) => {
    const deps = getOrCreateRuntimeDeps();
    if (deps) {
      void handleTabRemovedCleanup(tabId, deps.sessionStore).catch(
        () => undefined,
      );
    }
  });

  chromeApi.tabs?.onUpdated.addListener(
    (tabId: number, changeInfo: chrome.tabs.TabChangeInfo) => {
      const deps = getOrCreateRuntimeDeps();
      if (deps) {
        void handleTabUpdatedCleanup(tabId, changeInfo, deps.sessionStore).catch(
          () => undefined,
        );
      }
    },
  );
}

registerServiceWorkerListeners();
