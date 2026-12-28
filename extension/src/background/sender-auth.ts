import { resolveSenderOriginUrl } from "../shared/field-event-normalizer.js";
import type {
  ExtensionErrorResponse,
  ExtensionToContentMessage,
} from "../shared/types.js";
import type { MonitoringRepository } from "../storage/monitoring-store.js";
import type { SessionMonitoringRepository } from "../storage/session-store.js";
import {
  type PermissionsManager,
  toMonitorablePageOrigin,
} from "./permissions.js";
import type { ScriptRegistry } from "./script-registry.js";

export interface TabLookupAdapter {
  get(tabId: number): Promise<chrome.tabs.Tab>;
  query(queryInfo: chrome.tabs.QueryInfo): Promise<chrome.tabs.Tab[]>;
  sendMessage?: (
    tabId: number,
    message: ExtensionToContentMessage,
    documentId?: string,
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

export function invalidRequest(message: string): ExtensionErrorResponse {
  return {
    ok: false,
    errorCode: "INVALID_REQUEST",
    message,
  };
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
  if (
    typeof senderUrl === "string" &&
    !senderUrl.startsWith(expectedUrlPrefix)
  ) {
    return false;
  }

  if (sender.tab === undefined) {
    return typeof senderOrigin === "string" || typeof senderUrl === "string";
  }

  return typeof senderUrl === "string";
}

export async function authorizeContentSender(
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

  const state = await (deps.monitoringStore.getConsent?.(now) ?? deps.monitoringStore.getState(now));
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

  const hasTempTab =
    sender.frameId === 0 &&
    (await deps.sessionStore.hasActiveTab(tabId, pageOrigin));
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
