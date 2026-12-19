import {
  isDefaultPortOrigin,
  isNormalizedPageOrigin,
  toOriginMatchPattern,
  toPageOrigin,
} from "../security/redaction.js";
import type { MonitoringStatus, SiteAccessMode } from "../shared/types.js";
import type { MonitoringRepository } from "../storage/monitoring-store.js";
import type { ScriptRegistry } from "./script-registry.js";

const RESTRICTED_WEB_HOSTS: ReadonlySet<string> = new Set([
  "chromewebstore.google.com",
  "chrome.google.com",
]);

export interface ChromePermissionsAdapter {
  getAll(): Promise<chrome.permissions.Permissions>;
  contains(permissions: chrome.permissions.Permissions): Promise<boolean>;
  remove(permissions: chrome.permissions.Permissions): Promise<boolean>;
}

export function getChromePermissionsAdapter():
  | ChromePermissionsAdapter
  | undefined {
  const globalWithChrome = globalThis as { readonly chrome?: typeof chrome };
  const permissions = globalWithChrome.chrome?.permissions;
  if (!permissions) {
    return undefined;
  }
  return {
    getAll: () => permissions.getAll(),
    contains: (query) => permissions.contains(query),
    remove: (query) => permissions.remove(query),
  };
}

/**
 * Checks whether a normalized origin is eligible for field monitoring.
 * Excludes non-HTTP(S) schemes and Chrome Web Store domains.
 */
export function isMonitorableOrigin(pageOrigin: string): boolean {
  if (!isNormalizedPageOrigin(pageOrigin)) {
    return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(pageOrigin);
  } catch {
    return false;
  }

  if (parsed.hostname.includes("*")) {
    return false;
  }

  return !RESTRICTED_WEB_HOSTS.has(parsed.hostname);
}

/**
 * Converts a Chrome URL string to a monitorable normalized pageOrigin,
 * returning null for restricted schemes, opaque origins, or Web Store hosts.
 */
export function toMonitorablePageOrigin(rawUrl: string): string | null {
  const origin = toPageOrigin(rawUrl);
  if (origin === null || !isMonitorableOrigin(origin)) {
    return null;
  }
  return origin;
}

export type PersistentOriginSupportResult =
  | {
      readonly supported: true;
      readonly pageOrigin: string;
      readonly matchPattern: string;
    }
  | {
      readonly supported: false;
      readonly reason: string;
    };

/**
 * Checks whether persistent optional_host_permissions monitoring is supported
 * for a normalized origin (excludes non-HTTP(S), Web Store hosts, and non-default ports).
 */
export function supportsPersistentOriginMonitoring(pageOrigin: string): boolean {
  return isMonitorableOrigin(pageOrigin) && isDefaultPortOrigin(pageOrigin);
}

/**
 * Evaluates persistent origin monitoring eligibility explicitly without
 * broadening non-default port origins into host-wide Chrome match patterns.
 */
export function checkPersistentOriginSupport(
  pageOrigin: string,
): PersistentOriginSupportResult {
  if (!isMonitorableOrigin(pageOrigin)) {
    return {
      supported: false,
      reason: "Origin is restricted or invalid for monitoring.",
    };
  }

  const matchPattern = toOriginMatchPattern(pageOrigin);
  if (matchPattern === null) {
    return {
      supported: false,
      reason:
        "Persistent origin monitoring is unsupported for origins with non-default ports.",
    };
  }

  return {
    supported: true,
    pageOrigin,
    matchPattern,
  };
}

/**
 * Extracts strictly single-origin, default-port HTTP/HTTPS entries from Chrome
 * permission patterns. Rejects <all_urls>, wildcards, paths, and ports.
 */
export function extractSingleOriginsFromPatterns(
  patterns: readonly string[],
): string[] {
  const uniqueOrigins = new Set<string>();

  for (const pattern of patterns) {
    if (
      pattern === "<all_urls>" ||
      (pattern.includes("*") && !pattern.endsWith("/*"))
    ) {
      continue;
    }

    const normalizedInput = pattern.endsWith("/*")
      ? pattern.slice(0, -1)
      : pattern;
    if (normalizedInput.includes("*")) {
      continue;
    }

    let parsed: URL;
    try {
      parsed = new URL(normalizedInput);
    } catch {
      continue;
    }

    if (
      (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
      parsed.port !== "" ||
      parsed.pathname !== "/" ||
      parsed.search !== "" ||
      parsed.hash !== "" ||
      parsed.username !== "" ||
      parsed.password !== ""
    ) {
      continue;
    }

    if (supportsPersistentOriginMonitoring(parsed.origin)) {
      uniqueOrigins.add(parsed.origin);
    }
  }

  return [...uniqueOrigins];
}

export interface MonitoringStatusInputs {
  readonly isIncognito: boolean;
  readonly currentOrigin: string | null;
  readonly globalEnabled: boolean;
  readonly pausedOrigins: readonly string[];
  readonly hasPersistentOriginPermission: boolean;
  readonly hasTemporaryTabAccess: boolean;
  readonly hasMonitoringCapability: boolean;
  readonly isPersistentScriptRegistered?: boolean;
  readonly isTabScriptReady?: boolean;
}

export function resolveSiteAccessAndStatus(inputs: MonitoringStatusInputs): {
  readonly siteAccessMode: SiteAccessMode;
  readonly status: MonitoringStatus;
} {
  if (
    inputs.isIncognito ||
    inputs.currentOrigin === null ||
    !isMonitorableOrigin(inputs.currentOrigin)
  ) {
    return { siteAccessMode: "none", status: "unavailable" };
  }

  const siteAccessMode: SiteAccessMode = inputs.hasPersistentOriginPermission
    ? "persistent_origin"
    : inputs.hasTemporaryTabAccess
      ? "active_tab_temporary"
      : "none";

  const isOriginPaused = inputs.pausedOrigins.includes(inputs.currentOrigin);
  if (!inputs.globalEnabled || isOriginPaused || siteAccessMode === "none") {
    return { siteAccessMode, status: "paused" };
  }

  if (!inputs.hasMonitoringCapability) {
    return { siteAccessMode, status: "unavailable" };
  }

  const isTabReady = inputs.isTabScriptReady ?? true;
  if (
    siteAccessMode === "persistent_origin" &&
    (!(inputs.isPersistentScriptRegistered ?? true) || !isTabReady)
  ) {
    return { siteAccessMode, status: "unavailable" };
  }

  if (siteAccessMode === "active_tab_temporary" && !isTabReady) {
    return { siteAccessMode, status: "unavailable" };
  }

  return { siteAccessMode, status: "active" };
}

export class PermissionsManager {
  private readonly permissions: ChromePermissionsAdapter;
  private readonly monitoringStore: MonitoringRepository;
  private readonly scriptRegistry: ScriptRegistry | undefined;
  private syncQueue: Promise<unknown> = Promise.resolve();

  public constructor(
    permissions: ChromePermissionsAdapter,
    monitoringStore: MonitoringRepository,
    scriptRegistry?: ScriptRegistry,
  ) {
    this.permissions = permissions;
    this.monitoringStore = monitoringStore;
    this.scriptRegistry = scriptRegistry;
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.syncQueue.then(operation, operation);
    this.syncQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private async runSyncAuthorizedOriginsFromChrome(
    now: number,
  ): Promise<readonly string[]> {
    const granted = await this.permissions.getAll();
    const grantedOrigins = extractSingleOriginsFromPatterns(
      granted.origins ?? [],
    );
    const updatedState = await this.monitoringStore.syncAuthorizedOrigins(
      grantedOrigins,
      now,
    );
    if (this.scriptRegistry !== undefined) {
      await this.scriptRegistry.syncPersistentOrigins(
        updatedState.authorizedOrigins,
      );
    }
    return updatedState.authorizedOrigins;
  }

  /**
   * Reconciles stored authorizedOrigins against Chrome's authoritative
   * chrome.permissions.getAll() grant list inside a serialized queue so
   * older permission reads cannot overwrite newer revocations.
   */
  public syncAuthorizedOriginsFromChrome(
    now: number = Date.now(),
  ): Promise<readonly string[]> {
    return this.enqueue(() => this.runSyncAuthorizedOriginsFromChrome(now));
  }

  public async hasOriginPermission(pageOrigin: string): Promise<boolean> {
    const support = checkPersistentOriginSupport(pageOrigin);
    if (!support.supported) {
      return false;
    }
    return this.permissions.contains({ origins: [support.matchPattern] });
  }

  public revokeOriginPermission(
    pageOrigin: string,
    now: number = Date.now(),
  ): Promise<readonly string[]> {
    const support = checkPersistentOriginSupport(pageOrigin);
    if (!support.supported) {
      return Promise.reject(new Error(support.reason));
    }

    return this.enqueue(async () => {
      await this.permissions.remove({ origins: [support.matchPattern] });
      return this.runSyncAuthorizedOriginsFromChrome(now);
    });
  }
}
