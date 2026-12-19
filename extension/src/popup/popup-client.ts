import {
  checkPersistentOriginSupport,
  toMonitorablePageOrigin,
} from "../background/permissions.js";
import { getChromeRuntime } from "../shared/chrome-runtime.js";
import type {
  ExtensionRuntimeRequest,
  ExtensionStatusSnapshot,
  MonitoringRuntimeRequest,
  MonitoringStateSummary,
} from "../shared/types.js";
import {
  isExtensionRuntimeResponse,
  isMonitoringRuntimeResponse,
} from "../shared/validation.js";
import { SESSION_STORAGE_KEY } from "../storage/session-store.js";

export interface ActiveTabInfo {
  readonly tabId: number | null;
  readonly incognito: boolean;
  readonly pageOrigin: string | null;
}

export interface PersistentPermissionSupport {
  readonly supported: boolean;
  readonly matchPattern?: string;
  readonly reason?: string;
}

export interface PopupClient {
  getExtensionStatus(): Promise<ExtensionStatusSnapshot>;
  getActiveTab(): Promise<ActiveTabInfo>;
  getMonitoringState(tabId?: number | null): Promise<MonitoringStateSummary>;
  activateTabMonitoring(tabId: number): Promise<{
    readonly tabId: number;
    readonly pageOrigin: string;
  }>;
  setGlobalMonitoring(enabled: boolean): Promise<MonitoringStateSummary>;
  setOriginPaused(
    pageOrigin: string,
    paused: boolean,
  ): Promise<MonitoringStateSummary>;
  clearMonitoringHistory(
    scope: "all" | "origin",
    pageOrigin?: string,
  ): Promise<number>;
  syncOriginPermissions(): Promise<readonly string[]>;
  checkPersistentSupport(pageOrigin: string): PersistentPermissionSupport;
  requestOriginPermission(matchPattern: string): Promise<boolean>;
  removeOriginPermission(matchPattern: string): Promise<boolean>;
  subscribeSessionChanges(listener: () => void): () => void;
}

export type PopupSendMessage = (
  request: ExtensionRuntimeRequest | MonitoringRuntimeRequest,
) => Promise<unknown>;

export interface PopupBrowserAdapters {
  readonly sendMessage?: PopupSendMessage;
  readonly getActiveTab?: () => Promise<ActiveTabInfo>;
  readonly requestOriginPermission?: (matchPattern: string) => Promise<boolean>;
  readonly removeOriginPermission?: (matchPattern: string) => Promise<boolean>;
  readonly subscribeSessionChanges?: (listener: () => void) => () => void;
}

function defaultSendMessage(
  request: ExtensionRuntimeRequest | MonitoringRuntimeRequest,
): Promise<unknown> {
  const runtime = getChromeRuntime();
  if (!runtime) {
    return Promise.reject(
      new Error("Chrome extension runtime API is unavailable."),
    );
  }
  return runtime.sendMessage(request);
}

async function defaultGetActiveTab(): Promise<ActiveTabInfo> {
  const globalWithChrome = globalThis as {
    readonly chrome?: Partial<typeof chrome>;
  };
  const tabsApi = globalWithChrome.chrome?.tabs;
  if (!tabsApi) {
    return { tabId: null, incognito: false, pageOrigin: null };
  }

  const tabs = await tabsApi.query({
    active: true,
    lastFocusedWindow: true,
  });
  const activeTab = tabs[0];
  if (!activeTab) {
    return { tabId: null, incognito: false, pageOrigin: null };
  }

  const tabId =
    typeof activeTab.id === "number" &&
    Number.isInteger(activeTab.id) &&
    activeTab.id >= 0
      ? activeTab.id
      : null;
  const incognito = activeTab.incognito;
  // Redact URL immediately to normalized origin (never retain path, query, or fragment).
  const pageOrigin =
    !incognito && typeof activeTab.url === "string"
      ? toMonitorablePageOrigin(activeTab.url)
      : null;

  return { tabId, incognito, pageOrigin };
}

function defaultRequestOriginPermission(matchPattern: string): Promise<boolean> {
  const globalWithChrome = globalThis as {
    readonly chrome?: Partial<typeof chrome>;
  };
  const permissions = globalWithChrome.chrome?.permissions;
  if (!permissions) {
    return Promise.reject(
      new Error("Chrome permissions API is unavailable."),
    );
  }
  return permissions.request({ origins: [matchPattern] });
}

function defaultRemoveOriginPermission(matchPattern: string): Promise<boolean> {
  const globalWithChrome = globalThis as {
    readonly chrome?: Partial<typeof chrome>;
  };
  const permissions = globalWithChrome.chrome?.permissions;
  if (!permissions) {
    return Promise.reject(
      new Error("Chrome permissions API is unavailable."),
    );
  }
  return permissions.remove({ origins: [matchPattern] });
}

function defaultSubscribeSessionChanges(listener: () => void): () => void {
  const globalWithChrome = globalThis as {
    readonly chrome?: Partial<typeof chrome>;
  };
  const onChanged = globalWithChrome.chrome?.storage?.onChanged;
  if (!onChanged) {
    return () => undefined;
  }

  const handleChange = (
    changes: Record<string, chrome.storage.StorageChange>,
    areaName: string,
  ): void => {
    if (areaName === "session" && SESSION_STORAGE_KEY in changes) {
      listener();
    }
  };

  onChanged.addListener(handleChange);
  return () => {
    onChanged.removeListener(handleChange);
  };
}

async function sendAndValidateMonitoring(
  sendMessage: PopupSendMessage,
  request: MonitoringRuntimeRequest,
) {
  const rawResponse = await sendMessage(request);
  if (!isMonitoringRuntimeResponse(rawResponse)) {
    throw new Error("Received an unexpected response from the service worker.");
  }
  if (!rawResponse.ok) {
    throw new Error(rawResponse.message);
  }
  return rawResponse;
}

export function createPopupClient(
  adapters: PopupBrowserAdapters = {},
): PopupClient {
  const sendMessage = adapters.sendMessage ?? defaultSendMessage;
  const getActiveTab = adapters.getActiveTab ?? defaultGetActiveTab;
  const requestPermission =
    adapters.requestOriginPermission ?? defaultRequestOriginPermission;
  const removePermission =
    adapters.removeOriginPermission ?? defaultRemoveOriginPermission;
  const subscribeSessionChanges =
    adapters.subscribeSessionChanges ?? defaultSubscribeSessionChanges;

  return {
    async getExtensionStatus(): Promise<ExtensionStatusSnapshot> {
      const rawResponse = await sendMessage({ type: "GET_EXTENSION_STATUS" });
      if (!isExtensionRuntimeResponse(rawResponse)) {
        throw new Error(
          "Received an unexpected response from the service worker.",
        );
      }
      if (!rawResponse.ok) {
        throw new Error(rawResponse.message);
      }
      return rawResponse;
    },

    getActiveTab,

    async getMonitoringState(
      tabId?: number | null,
    ): Promise<MonitoringStateSummary> {
      const request: MonitoringRuntimeRequest =
        typeof tabId === "number" && Number.isInteger(tabId) && tabId >= 0
          ? { type: "GET_MONITORING_STATE", tabId }
          : { type: "GET_MONITORING_STATE" };
      const response = await sendAndValidateMonitoring(sendMessage, request);
      if (response.kind !== "MONITORING_STATE") {
        throw new Error(
          "Received an unexpected response from the service worker.",
        );
      }
      return response.summary;
    },

    async activateTabMonitoring(tabId: number) {
      const response = await sendAndValidateMonitoring(sendMessage, {
        type: "ACTIVATE_TAB_MONITORING",
        tabId,
      });
      if (response.kind !== "TAB_ACTIVATED") {
        throw new Error(
          "Received an unexpected response from the service worker.",
        );
      }
      return {
        tabId: response.tabId,
        pageOrigin: response.pageOrigin,
      };
    },

    async setGlobalMonitoring(
      enabled: boolean,
    ): Promise<MonitoringStateSummary> {
      const response = await sendAndValidateMonitoring(sendMessage, {
        type: "SET_GLOBAL_MONITORING",
        enabled,
      });
      if (response.kind !== "MONITORING_STATE") {
        throw new Error(
          "Received an unexpected response from the service worker.",
        );
      }
      return response.summary;
    },

    async setOriginPaused(
      pageOrigin: string,
      paused: boolean,
    ): Promise<MonitoringStateSummary> {
      const response = await sendAndValidateMonitoring(sendMessage, {
        type: "SET_ORIGIN_PAUSED",
        pageOrigin,
        paused,
      });
      if (response.kind !== "MONITORING_STATE") {
        throw new Error(
          "Received an unexpected response from the service worker.",
        );
      }
      return response.summary;
    },

    async clearMonitoringHistory(
      scope: "all" | "origin",
      pageOrigin?: string,
    ): Promise<number> {
      const request: MonitoringRuntimeRequest =
        scope === "origin" && pageOrigin !== undefined
          ? { type: "CLEAR_MONITORING_HISTORY", scope: "origin", pageOrigin }
          : { type: "CLEAR_MONITORING_HISTORY", scope: "all" };
      const response = await sendAndValidateMonitoring(sendMessage, request);
      if (response.kind !== "HISTORY_CLEARED") {
        throw new Error(
          "Received an unexpected response from the service worker.",
        );
      }
      return response.removedCount;
    },

    async syncOriginPermissions(): Promise<readonly string[]> {
      const response = await sendAndValidateMonitoring(sendMessage, {
        type: "SYNC_ORIGIN_PERMISSIONS",
      });
      if (response.kind !== "PERMISSIONS_SYNCED") {
        throw new Error(
          "Received an unexpected response from the service worker.",
        );
      }
      return response.authorizedOrigins;
    },

    checkPersistentSupport(pageOrigin: string): PersistentPermissionSupport {
      const support = checkPersistentOriginSupport(pageOrigin);
      if (!support.supported) {
        return { supported: false, reason: support.reason };
      }
      return { supported: true, matchPattern: support.matchPattern };
    },

    requestOriginPermission(matchPattern: string): Promise<boolean> {
      return requestPermission(matchPattern);
    },

    removeOriginPermission(matchPattern: string): Promise<boolean> {
      return removePermission(matchPattern);
    },

    subscribeSessionChanges(listener: () => void): () => void {
      return subscribeSessionChanges(listener);
    },
  };
}
