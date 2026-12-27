import {
  supportsPersistentOriginMonitoring,
} from "./permissions.js";
import { toOriginMatchPattern } from "../security/redaction.js";

export const CONTENT_FIELD_MONITOR_SCRIPT_ID = "pss-field-monitor";
export const CONTENT_FIELD_MONITOR_FILE = "content-field-monitor.js";

export interface ChromeScriptingAdapter {
  executeScript(
    injection: chrome.scripting.ScriptInjection<unknown[], unknown>,
  ): Promise<chrome.scripting.InjectionResult<unknown>[]>;
  registerContentScripts(
    scripts: chrome.scripting.RegisteredContentScript[],
  ): Promise<void>;
  updateContentScripts(
    scripts: chrome.scripting.RegisteredContentScript[],
  ): Promise<void>;
  unregisterContentScripts(
    filter?: chrome.scripting.ContentScriptFilter,
  ): Promise<void>;
  getRegisteredContentScripts(
    filter?: chrome.scripting.ContentScriptFilter,
  ): Promise<chrome.scripting.RegisteredContentScript[]>;
}

export function getChromeScriptingAdapter():
  | ChromeScriptingAdapter
  | undefined {
  const globalWithChrome = globalThis as {
    readonly chrome?: Partial<typeof chrome>;
  };
  const scripting = globalWithChrome.chrome?.scripting;
  if (typeof scripting?.executeScript !== "function") {
    return undefined;
  }

  // Some Chromium builds support one-shot injection without dynamic registrations.
  // Never report persistent coverage from permissions alone.
  const dynamic = typeof scripting.getRegisteredContentScripts === "function" &&
    typeof scripting.registerContentScripts === "function" &&
    typeof scripting.unregisterContentScripts === "function";
  const unavailable = () => Promise.reject(new Error("Persistent script registration unavailable."));
  return {
    executeScript: (injection) => scripting.executeScript(injection),
    registerContentScripts: (scripts) =>
      dynamic ? scripting.registerContentScripts(scripts) : unavailable(),
    updateContentScripts: (scripts) => typeof scripting.updateContentScripts === "function"
      ? scripting.updateContentScripts(scripts) : unavailable(),
    unregisterContentScripts: (filter) =>
      typeof scripting.unregisterContentScripts === "function" ? scripting.unregisterContentScripts(filter) : unavailable(),
    getRegisteredContentScripts: (filter) =>
      typeof scripting.getRegisteredContentScripts === "function"
        ? scripting.getRegisteredContentScripts(filter) : Promise.resolve([]),
  };
}

export class ScriptRegistry {
  private readonly scripting: ChromeScriptingAdapter;

  public constructor(scripting: ChromeScriptingAdapter) {
    this.scripting = scripting;
  }

  /**
   * Injects the isolated-world field monitor into either top-frame only
   * (activeTab) or all frames (persistent origin recovery/unpause).
   */
  public async injectMonitor(
    tabId: number,
    options: { readonly allFrames: boolean; readonly frameIds?: readonly number[] },
  ): Promise<boolean> {
    if (!Number.isInteger(tabId) || tabId < 0) {
      return false;
    }

    const target: chrome.scripting.InjectionTarget =
      options.frameIds && options.frameIds.length > 0
        ? { tabId, frameIds: [...options.frameIds] }
        : options.allFrames
          ? { tabId, allFrames: true }
          : { tabId, frameIds: [0] };

    try {
      const results = await this.scripting.executeScript({
        target,
        files: [CONTENT_FIELD_MONITOR_FILE],
      });
      return Array.isArray(results) && results.length > 0;
    } catch {
      return false;
    }
  }

  /**
   * Injects the isolated-world field monitor into the top frame only for
   * temporary activeTab monitoring, returning true only when Chrome reports
   * at least one injection result without throwing.
   */
  public injectActiveTabMonitor(tabId: number): Promise<boolean> {
    return this.injectMonitor(tabId, { allFrames: false });
  }

  public async syncPersistentOrigins(
    authorizedOrigins: readonly string[],
  ): Promise<void> {
    const matches: string[] = [];
    for (const origin of authorizedOrigins) {
      if (!supportsPersistentOriginMonitoring(origin)) {
        continue;
      }
      const pattern = toOriginMatchPattern(origin);
      if (pattern !== null) {
        matches.push(pattern);
      }
    }

    const existing = await this.scripting.getRegisteredContentScripts({
      ids: [CONTENT_FIELD_MONITOR_SCRIPT_ID],
    });

    if (matches.length === 0) {
      if (existing.length > 0) {
        await this.scripting.unregisterContentScripts({
          ids: [CONTENT_FIELD_MONITOR_SCRIPT_ID],
        });
      }
      return;
    }

    const scriptConfig: chrome.scripting.RegisteredContentScript = {
      id: CONTENT_FIELD_MONITOR_SCRIPT_ID,
      matches,
      js: [CONTENT_FIELD_MONITOR_FILE],
      runAt: "document_idle",
      world: "ISOLATED",
      allFrames: true,
      persistAcrossSessions: true,
    };

    if (existing.length > 0) {
      await this.scripting.updateContentScripts([scriptConfig]);
    } else {
      await this.scripting.registerContentScripts([scriptConfig]);
    }
  }

  public async isOriginRegistered(pageOrigin: string): Promise<boolean> {
    if (!supportsPersistentOriginMonitoring(pageOrigin)) {
      return false;
    }
    const pattern = toOriginMatchPattern(pageOrigin);
    if (pattern === null) {
      return false;
    }

    try {
      const existing = await this.scripting.getRegisteredContentScripts({
        ids: [CONTENT_FIELD_MONITOR_SCRIPT_ID],
      });
      return existing.some(
        (script) =>
          Array.isArray(script.matches) && script.matches.includes(pattern),
      );
    } catch {
      return false;
    }
  }
}
