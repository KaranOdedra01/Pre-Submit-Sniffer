import { isNormalizedPageOrigin } from "../security/redaction.js";
import type {
  NetworkFrameReadiness,
  SessionMonitoringState,
  TemporaryTabAuthorization,
} from "../shared/types.js";
import {
  isLegacySessionMonitoringState,
  isM1SessionMonitoringState,
  isSessionMonitoringState,
} from "../shared/validation.js";
import type { StorageAreaAdapter } from "./monitoring-store.js";

export const SESSION_STORAGE_KEY = "pss_m1_session_v1";
export const MAX_CLEANUP_EPOCH_ENTRIES = 256;

export interface AddReadyTabIfAuthorizedInput {
  readonly tabId: number;
  readonly pageOrigin: string;
  readonly hasPersistentAuth: boolean;
  readonly expectedCleanupEpoch?: number;
}

export interface AddReadyTabIfAuthorizedResult {
  readonly added: boolean;
  readonly state: SessionMonitoringState;
}

export interface AddReadyNetworkFrameIfAuthorizedInput {
  readonly documentId?: string;
  readonly tabId: number;
  readonly frameId: number;
  readonly pageOrigin: string;
  readonly hasPersistentAuth: boolean;
  readonly expectedCleanupEpoch?: number;
  readonly expectedOriginCleanupEpoch?: number;
}

export interface AddReadyNetworkFrameIfAuthorizedResult {
  readonly added: boolean;
  readonly state: SessionMonitoringState;
}

export interface SessionMonitoringRepository {
  getState(): Promise<SessionMonitoringState>;
  hasActiveTab(tabId: number, pageOrigin: string): Promise<boolean>;
  addActiveTab(
    tabId: number,
    pageOrigin: string,
  ): Promise<SessionMonitoringState>;
  removeActiveTab(tabId: number): Promise<SessionMonitoringState>;
  hasReadyTab(tabId: number, pageOrigin: string): Promise<boolean>;
  addReadyTab(
    tabId: number,
    pageOrigin: string,
  ): Promise<SessionMonitoringState>;
  addReadyTabIfAuthorized(
    input: AddReadyTabIfAuthorizedInput,
  ): Promise<AddReadyTabIfAuthorizedResult>;
  getTabCleanupEpoch?(tabId: number): number;
  getOriginCleanupEpoch?(pageOrigin: string): number;
  removeReadyTab(tabId: number): Promise<SessionMonitoringState>;
  removeReadyTabForOrigin?(
    tabId: number,
    pageOrigin: string,
  ): Promise<SessionMonitoringState>;
  hasReadyNetworkFrame?(
    tabId: number,
    frameId: number,
    pageOrigin: string,
    documentId?: string,
  ): Promise<boolean>;
  addReadyNetworkFrameIfAuthorized?(
    input: AddReadyNetworkFrameIfAuthorizedInput,
  ): Promise<AddReadyNetworkFrameIfAuthorizedResult>;
  removeReadyNetworkFrame?(
    tabId: number,
    frameId: number,
    pageOrigin?: string,
    documentId?: string,
  ): Promise<SessionMonitoringState>;
  removeReadyNetworkFramesForOrigin?(
    pageOrigin: string,
  ): Promise<SessionMonitoringState>;
  reconcileUrlOrigin(
    tabId: number,
    nextOrigin: string,
  ): Promise<SessionMonitoringState>;
  removeTab(tabId: number, removed?: (frame: NetworkFrameReadiness) => void): Promise<SessionMonitoringState>;
  clear(): Promise<void>;
}

export function createDefaultSessionState(): SessionMonitoringState {
  return {
    activeTabs: [],
    readyTabs: [],
    readyNetworkFrames: [],
  };
}

export function getChromeSessionStorageAdapter():
  | StorageAreaAdapter
  | undefined {
  const globalWithChrome = globalThis as { readonly chrome?: typeof chrome };
  const session = globalWithChrome.chrome?.storage.session;
  if (!session) {
    return undefined;
  }
  return {
    get: (key: string) => session.get(key),
    set: (items: Record<string, unknown>) => session.set(items),
  };
}

function deduplicateByTabId(
  entries: readonly TemporaryTabAuthorization[],
): TemporaryTabAuthorization[] {
  const byTabId = new Map<number, TemporaryTabAuthorization>();
  for (const entry of entries) {
    byTabId.set(entry.tabId, entry);
  }
  return [...byTabId.values()];
}

function deduplicateNetworkFrames(
  entries: readonly NetworkFrameReadiness[],
): NetworkFrameReadiness[] {
  const byFrameKey = new Map<string, NetworkFrameReadiness>();
  for (const entry of entries) {
    byFrameKey.set(`${String(entry.tabId)}:${String(entry.frameId)}`, entry);
  }
  return [...byFrameKey.values()];
}

export class ChromeSessionMonitoringStore
  implements SessionMonitoringRepository
{
  private readonly storage: StorageAreaAdapter;
  private writeQueue: Promise<unknown> = Promise.resolve();
  private pendingRead: Promise<SessionMonitoringState> | undefined;
  private readonly tabCleanupEpoch = new Map<number, number>();
  private tabEpochBaseline = 0;
  private readonly originCleanupEpoch = new Map<string, number>();
  private originEpochBaseline = 0;
  private globalClearEpoch = 0;

  public constructor(storage: StorageAreaAdapter) {
    this.storage = storage;
  }

  public getTabCleanupEpoch(tabId: number): number {
    return (
      this.globalClearEpoch +
      (this.tabCleanupEpoch.get(tabId) ?? this.tabEpochBaseline)
    );
  }

  public getOriginCleanupEpoch(pageOrigin: string): number {
    return (
      this.globalClearEpoch +
      (this.originCleanupEpoch.get(pageOrigin) ?? this.originEpochBaseline)
    );
  }

  public getEpochMapSizesForTesting(): {
    readonly tabMapSize: number;
    readonly originMapSize: number;
  } {
    return {
      tabMapSize: this.tabCleanupEpoch.size,
      originMapSize: this.originCleanupEpoch.size,
    };
  }

  private bumpBoundedEpoch<K>(
    map: Map<K, number>,
    key: K,
    currentBaseline: number,
  ): number {
    const next = (map.get(key) ?? currentBaseline) + 1;
    if (!Number.isSafeInteger(this.globalClearEpoch + next)) {
      throw new RangeError("Session cleanup epoch exceeded safe integer range.");
    }
    map.delete(key);
    map.set(key, next);
    if (map.size > MAX_CLEANUP_EPOCH_ENTRIES) {
      const oldest = map.entries().next().value;
      if (oldest !== undefined) {
        map.delete(oldest[0]);
        return Math.max(currentBaseline, oldest[1]);
      }
    }
    return currentBaseline;
  }

  private bumpTabCleanupEpoch(tabId: number): void {
    this.tabEpochBaseline = this.bumpBoundedEpoch(
      this.tabCleanupEpoch,
      tabId,
      this.tabEpochBaseline,
    );
  }

  /**
   * Monotonically increments the per-origin epoch while bounding map size to
   * MAX_CLEANUP_EPOCH_ENTRIES by raising originEpochBaseline on oldest eviction,
   * so an evicted origin never reverts to a pre-revocation epoch.
   */
  private bumpOriginCleanupEpoch(pageOrigin: string): void {
    this.originEpochBaseline = this.bumpBoundedEpoch(
      this.originCleanupEpoch,
      pageOrigin,
      this.originEpochBaseline,
    );
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    this.pendingRead = undefined;
    const next = this.writeQueue.then(operation, operation);
    this.writeQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private async readNormalizedState(): Promise<{
    state: SessionMonitoringState;
    changed: boolean;
  }> {
    const rawMap = await this.storage.get(SESSION_STORAGE_KEY);
    const rawState = rawMap[SESSION_STORAGE_KEY];

    let baseState: SessionMonitoringState;
    let migrated = false;

    if (isSessionMonitoringState(rawState)) {
      baseState = rawState;
    } else if (isM1SessionMonitoringState(rawState)) {
      baseState = {
        activeTabs: rawState.activeTabs,
        readyTabs: rawState.readyTabs,
        readyNetworkFrames: [],
      };
      migrated = true;
    } else if (isLegacySessionMonitoringState(rawState)) {
      baseState = {
        activeTabs: rawState.activeTabs,
        readyTabs: [],
        readyNetworkFrames: [],
      };
      migrated = true;
    } else {
      return {
        state: createDefaultSessionState(),
        changed: rawState !== undefined,
      };
    }

    const deduplicatedActive = deduplicateByTabId(baseState.activeTabs);
    const deduplicatedReady = deduplicateByTabId(baseState.readyTabs);
    const deduplicatedNetworkFrames = deduplicateNetworkFrames(
      baseState.readyNetworkFrames,
    );
    const changed =
      migrated ||
      deduplicatedActive.length !== baseState.activeTabs.length ||
      deduplicatedReady.length !== baseState.readyTabs.length ||
      deduplicatedNetworkFrames.length !== baseState.readyNetworkFrames.length;

    return {
      state: changed
        ? {
            activeTabs: deduplicatedActive,
            readyTabs: deduplicatedReady,
            readyNetworkFrames: deduplicatedNetworkFrames,
          }
        : baseState,
      changed,
    };
  }

  private async writeState(state: SessionMonitoringState): Promise<void> {
    await this.storage.set({ [SESSION_STORAGE_KEY]: state });
  }

  public getState(): Promise<SessionMonitoringState> {
    if (this.pendingRead) return this.pendingRead;
    const read = this.enqueue(async () => {
      const { state, changed } = await this.readNormalizedState();
      if (changed) {
        await this.writeState(state);
      }
      return state;
    });
    this.pendingRead = read;
    const release = () => {
      if (this.pendingRead === read) this.pendingRead = undefined;
    };
    void read.then(release, release);
    return read;
  }

  public hasActiveTab(tabId: number, pageOrigin: string): Promise<boolean> {
    if (
      !Number.isInteger(tabId) ||
      tabId < 0 ||
      !isNormalizedPageOrigin(pageOrigin)
    ) {
      return Promise.resolve(false);
    }

    return this.getState().then(state => state.activeTabs.some(
      (entry) => entry.tabId === tabId && entry.pageOrigin === pageOrigin,
    ));
  }

  public addActiveTab(
    tabId: number,
    pageOrigin: string,
  ): Promise<SessionMonitoringState> {
    if (!Number.isInteger(tabId) || tabId < 0) {
      return Promise.reject(new Error("Invalid tab ID."));
    }
    if (!isNormalizedPageOrigin(pageOrigin)) {
      return Promise.reject(new Error("Invalid normalized pageOrigin."));
    }

    return this.enqueue(async () => {
      const { state, changed } = await this.readNormalizedState();
      const existing = state.activeTabs.find((entry) => entry.tabId === tabId);
      if (existing && existing.pageOrigin === pageOrigin) {
        if (changed) {
          await this.writeState(state);
        }
        return state;
      }

      const nextTabs = state.activeTabs.filter(
        (entry) => entry.tabId !== tabId,
      );
      nextTabs.push({ tabId, pageOrigin });
      const nextState: SessionMonitoringState = {
        ...state,
        activeTabs: nextTabs,
      };
      await this.writeState(nextState);
      return nextState;
    });
  }

  public removeActiveTab(tabId: number): Promise<SessionMonitoringState> {
    if (!Number.isInteger(tabId) || tabId < 0) {
      return Promise.resolve(createDefaultSessionState());
    }

    return this.enqueue(async () => {
      const { state, changed } = await this.readNormalizedState();
      const filtered = state.activeTabs.filter(
        (entry) => entry.tabId !== tabId,
      );
      if (filtered.length === state.activeTabs.length) {
        if (changed) {
          await this.writeState(state);
        }
        return state;
      }

      const nextState: SessionMonitoringState = {
        ...state,
        activeTabs: filtered,
      };
      await this.writeState(nextState);
      return nextState;
    });
  }

  public hasReadyTab(tabId: number, pageOrigin: string): Promise<boolean> {
    if (
      !Number.isInteger(tabId) ||
      tabId < 0 ||
      !isNormalizedPageOrigin(pageOrigin)
    ) {
      return Promise.resolve(false);
    }

    return this.enqueue(async () => {
      const { state, changed } = await this.readNormalizedState();
      if (changed) {
        await this.writeState(state);
      }
      return state.readyTabs.some(
        (entry) => entry.tabId === tabId && entry.pageOrigin === pageOrigin,
      );
    });
  }

  public addReadyTab(
    tabId: number,
    pageOrigin: string,
  ): Promise<SessionMonitoringState> {
    if (!Number.isInteger(tabId) || tabId < 0) {
      return Promise.reject(new Error("Invalid tab ID."));
    }
    if (!isNormalizedPageOrigin(pageOrigin)) {
      return Promise.reject(new Error("Invalid normalized pageOrigin."));
    }

    return this.enqueue(async () => {
      const { state, changed } = await this.readNormalizedState();
      const existing = state.readyTabs.find((entry) => entry.tabId === tabId);
      if (existing && existing.pageOrigin === pageOrigin) {
        if (changed) {
          await this.writeState(state);
        }
        return state;
      }

      const nextReady = state.readyTabs.filter(
        (entry) => entry.tabId !== tabId,
      );
      nextReady.push({ tabId, pageOrigin });
      const nextState: SessionMonitoringState = {
        ...state,
        readyTabs: nextReady,
      };
      await this.writeState(nextState);
      return nextState;
    });
  }

  public addReadyTabIfAuthorized(
    input: AddReadyTabIfAuthorizedInput,
  ): Promise<AddReadyTabIfAuthorizedResult> {
    if (!Number.isInteger(input.tabId) || input.tabId < 0) {
      return Promise.reject(new Error("Invalid tab ID."));
    }
    if (!isNormalizedPageOrigin(input.pageOrigin)) {
      return Promise.reject(new Error("Invalid normalized pageOrigin."));
    }

    return this.enqueue(async () => {
      if (
        input.expectedCleanupEpoch !== undefined &&
        this.getTabCleanupEpoch(input.tabId) !== input.expectedCleanupEpoch
      ) {
        const { state } = await this.readNormalizedState();
        return { added: false, state };
      }

      const { state, changed } = await this.readNormalizedState();
      const hasTempAuth = state.activeTabs.some(
        (entry) =>
          entry.tabId === input.tabId && entry.pageOrigin === input.pageOrigin,
      );
      if (!hasTempAuth && !input.hasPersistentAuth) {
        if (changed) {
          await this.writeState(state);
        }
        return { added: false, state };
      }

      const existing = state.readyTabs.find(
        (entry) => entry.tabId === input.tabId,
      );
      if (existing && existing.pageOrigin === input.pageOrigin) {
        if (changed) {
          await this.writeState(state);
        }
        return { added: true, state };
      }

      const nextReady = state.readyTabs.filter(
        (entry) => entry.tabId !== input.tabId,
      );
      nextReady.push({ tabId: input.tabId, pageOrigin: input.pageOrigin });
      const nextState: SessionMonitoringState = {
        ...state,
        readyTabs: nextReady,
      };
      await this.writeState(nextState);
      return { added: true, state: nextState };
    });
  }

  public removeReadyTab(tabId: number): Promise<SessionMonitoringState> {
    if (!Number.isInteger(tabId) || tabId < 0) {
      return Promise.resolve(createDefaultSessionState());
    }

    return this.enqueue(async () => {
      this.bumpTabCleanupEpoch(tabId);
      const { state, changed } = await this.readNormalizedState();
      const filtered = state.readyTabs.filter(
        (entry) => entry.tabId !== tabId,
      );
      if (filtered.length === state.readyTabs.length) {
        if (changed) {
          await this.writeState(state);
        }
        return state;
      }

      const nextState: SessionMonitoringState = {
        ...state,
        readyTabs: filtered,
      };
      await this.writeState(nextState);
      return nextState;
    });
  }

  public removeReadyTabForOrigin(
    tabId: number,
    pageOrigin: string,
  ): Promise<SessionMonitoringState> {
    if (
      !Number.isInteger(tabId) ||
      tabId < 0 ||
      !isNormalizedPageOrigin(pageOrigin)
    ) {
      return Promise.resolve(createDefaultSessionState());
    }

    return this.enqueue(async () => {
      this.bumpTabCleanupEpoch(tabId);
      const { state, changed } = await this.readNormalizedState();
      const filtered = state.readyTabs.filter(
        (entry) => !(entry.tabId === tabId && entry.pageOrigin === pageOrigin),
      );
      if (filtered.length === state.readyTabs.length) {
        if (changed) {
          await this.writeState(state);
        }
        return state;
      }

      const nextState: SessionMonitoringState = {
        ...state,
        readyTabs: filtered,
      };
      await this.writeState(nextState);
      return nextState;
    });
  }

  public hasReadyNetworkFrame(
    tabId: number,
    frameId: number,
    pageOrigin: string,
    documentId?: string,
  ): Promise<boolean> {
    if (
      !Number.isInteger(tabId) ||
      tabId < 0 ||
      !Number.isInteger(frameId) ||
      frameId < 0 ||
      !isNormalizedPageOrigin(pageOrigin)
    ) {
      return Promise.resolve(false);
    }

    return this.getState().then(state => state.readyNetworkFrames.some(
      (entry) =>
        entry.tabId === tabId &&
        entry.frameId === frameId &&
        (documentId === undefined || entry.documentId === documentId) &&
        entry.pageOrigin === pageOrigin,
    ));
  }

  public addReadyNetworkFrameIfAuthorized(
    input: AddReadyNetworkFrameIfAuthorizedInput,
  ): Promise<AddReadyNetworkFrameIfAuthorizedResult> {
    if (!Number.isInteger(input.tabId) || input.tabId < 0) {
      return Promise.reject(new Error("Invalid tab ID."));
    }
    if (!Number.isInteger(input.frameId) || input.frameId < 0) {
      return Promise.reject(new Error("Invalid frame ID."));
    }
    if (!isNormalizedPageOrigin(input.pageOrigin)) {
      return Promise.reject(new Error("Invalid normalized pageOrigin."));
    }

    return this.enqueue(async () => {
      if (
        (input.expectedCleanupEpoch !== undefined &&
          this.getTabCleanupEpoch(input.tabId) !==
            input.expectedCleanupEpoch) ||
        (input.expectedOriginCleanupEpoch !== undefined &&
          this.getOriginCleanupEpoch(input.pageOrigin) !==
            input.expectedOriginCleanupEpoch)
      ) {
        const { state } = await this.readNormalizedState();
        return { added: false, state };
      }

      const { state, changed } = await this.readNormalizedState();
      // Temporary activeTab grants authorize only top-frame (frameId === 0);
      // persistent subframes require explicit permission matching their own origin.
      const hasTempAuth =
        input.frameId === 0 &&
        state.activeTabs.some(
          (entry) =>
            entry.tabId === input.tabId &&
            entry.pageOrigin === input.pageOrigin,
        );
      if (!hasTempAuth && !input.hasPersistentAuth) {
        if (changed) {
          await this.writeState(state);
        }
        return { added: false, state };
      }

      const existing = state.readyNetworkFrames.find(
        (entry) =>
          entry.tabId === input.tabId && entry.frameId === input.frameId,
      );
      if (existing && existing.pageOrigin === input.pageOrigin && existing.documentId === input.documentId) {
        if (changed) {
          await this.writeState(state);
        }
        return { added: true, state };
      }

      const nextFrames = state.readyNetworkFrames.filter(
        (entry) =>
          !(entry.tabId === input.tabId && entry.frameId === input.frameId),
      );
      nextFrames.push({
        tabId: input.tabId,
        frameId: input.frameId,
        pageOrigin: input.pageOrigin,
        ...(input.documentId ? { documentId: input.documentId } : {}),
      });
      const nextState: SessionMonitoringState = {
        ...state,
        readyTabs: input.frameId === 0 && input.documentId
          ? [...state.readyTabs.filter((t) => t.tabId !== input.tabId),
             { tabId: input.tabId, pageOrigin: input.pageOrigin }]
          : state.readyTabs,
        readyNetworkFrames: nextFrames,
      };
      await this.writeState(nextState);
      return { added: true, state: nextState };
    });
  }

  public removeReadyNetworkFrame(
    tabId: number,
    frameId: number,
    pageOrigin?: string,
    documentId?: string,
  ): Promise<SessionMonitoringState> {
    if (
      !Number.isInteger(tabId) ||
      tabId < 0 ||
      !Number.isInteger(frameId) ||
      frameId < 0 ||
      (pageOrigin !== undefined && !isNormalizedPageOrigin(pageOrigin))
    ) {
      return Promise.resolve(createDefaultSessionState());
    }

    return this.enqueue(async () => {
      if (!documentId) {
        this.bumpTabCleanupEpoch(tabId);
        if (pageOrigin !== undefined) this.bumpOriginCleanupEpoch(pageOrigin);
      }
      const { state, changed } = await this.readNormalizedState();
      const filtered: NetworkFrameReadiness[] = [];
      for (const entry of state.readyNetworkFrames) {
        const matches =
          entry.tabId === tabId &&
          entry.frameId === frameId &&
          (documentId === undefined || entry.documentId === documentId) &&
          (pageOrigin === undefined || entry.pageOrigin === pageOrigin);
        if (matches) {
          if (!documentId) this.bumpOriginCleanupEpoch(entry.pageOrigin);
        } else {
          filtered.push(entry);
        }
      }
      if (filtered.length === state.readyNetworkFrames.length) {
        if (changed) {
          await this.writeState(state);
        }
        return state;
      }

      const nextState: SessionMonitoringState = {
        ...state,
        readyTabs: documentId && frameId === 0
          ? state.readyTabs.filter((t) => t.tabId !== tabId)
          : state.readyTabs,
        readyNetworkFrames: filtered,
      };
      await this.writeState(nextState);
      return nextState;
    });
  }

  public removeReadyNetworkFramesForOrigin(
    pageOrigin: string,
  ): Promise<SessionMonitoringState> {
    if (!isNormalizedPageOrigin(pageOrigin)) {
      return Promise.resolve(createDefaultSessionState());
    }

    return this.enqueue(async () => {
      // Bump unconditionally so in-flight origin checks are invalidated even
      // when readyNetworkFrames does not yet contain a matching entry.
      this.bumpOriginCleanupEpoch(pageOrigin);
      const { state, changed } = await this.readNormalizedState();
      const remaining: NetworkFrameReadiness[] = [];
      for (const entry of state.readyNetworkFrames) {
        if (entry.pageOrigin === pageOrigin) {
          this.bumpTabCleanupEpoch(entry.tabId);
        } else {
          remaining.push(entry);
        }
      }
      if (remaining.length === state.readyNetworkFrames.length) {
        if (changed) {
          await this.writeState(state);
        }
        return state;
      }

      const nextState: SessionMonitoringState = {
        ...state,
        readyNetworkFrames: remaining,
      };
      await this.writeState(nextState);
      return nextState;
    });
  }

  public reconcileUrlOrigin(
    tabId: number,
    nextOrigin: string,
  ): Promise<SessionMonitoringState> {
    if (!Number.isInteger(tabId) || tabId < 0) {
      return Promise.resolve(createDefaultSessionState());
    }
    if (!isNormalizedPageOrigin(nextOrigin)) {
      return this.removeTab(tabId);
    }

    return this.enqueue(async () => {
      const { state, changed } = await this.readNormalizedState();
      const activeTabs = state.activeTabs.filter(
        (entry) => entry.tabId !== tabId || entry.pageOrigin === nextOrigin,
      );
      const readyTabs = state.readyTabs.filter(
        (entry) => entry.tabId !== tabId || entry.pageOrigin === nextOrigin,
      );
      const hasTopContinuity =
        state.activeTabs.some(
          (entry) => entry.tabId === tabId && entry.pageOrigin === nextOrigin,
        ) ||
        state.readyTabs.some(
          (entry) => entry.tabId === tabId && entry.pageOrigin === nextOrigin,
        ) ||
        state.readyNetworkFrames.some(
          (entry) =>
            entry.tabId === tabId &&
            entry.frameId === 0 &&
            entry.pageOrigin === nextOrigin,
        );
      const topOriginMismatch =
        activeTabs.length !== state.activeTabs.length ||
        readyTabs.length !== state.readyTabs.length ||
        state.readyNetworkFrames.some(
          (entry) =>
            entry.tabId === tabId &&
            entry.frameId === 0 &&
            entry.pageOrigin !== nextOrigin,
        );
      const hasAnyFramesForTab = state.readyNetworkFrames.some(
        (entry) => entry.tabId === tabId,
      );
      // Invalidate all tab frames on confirmed origin mismatch OR when subframe
      // entries exist without any established top-origin continuity record.
      const shouldInvalidateFrames =
        topOriginMismatch || (!hasTopContinuity && hasAnyFramesForTab);
      const readyNetworkFrames = shouldInvalidateFrames
        ? state.readyNetworkFrames.filter((entry) => entry.tabId !== tabId)
        : state.readyNetworkFrames;

      if (
        activeTabs.length === state.activeTabs.length &&
        readyTabs.length === state.readyTabs.length &&
        readyNetworkFrames.length === state.readyNetworkFrames.length
      ) {
        if (changed) {
          await this.writeState(state);
        }
        return state;
      }

      this.bumpTabCleanupEpoch(tabId);
      for (const entry of state.activeTabs) {
        if (entry.tabId === tabId && entry.pageOrigin !== nextOrigin) {
          this.bumpOriginCleanupEpoch(entry.pageOrigin);
        }
      }
      for (const entry of state.readyTabs) {
        if (entry.tabId === tabId && entry.pageOrigin !== nextOrigin) {
          this.bumpOriginCleanupEpoch(entry.pageOrigin);
        }
      }
      if (shouldInvalidateFrames) {
        for (const entry of state.readyNetworkFrames) {
          if (entry.tabId === tabId) {
            this.bumpOriginCleanupEpoch(entry.pageOrigin);
          }
        }
      }
      const nextState: SessionMonitoringState = {
        activeTabs,
        readyTabs,
        readyNetworkFrames,
      };
      await this.writeState(nextState);
      return nextState;
    });
  }

  public removeTab(tabId: number, removed?: (frame: NetworkFrameReadiness) => void): Promise<SessionMonitoringState> {
    if (!Number.isInteger(tabId) || tabId < 0) {
      return Promise.resolve(createDefaultSessionState());
    }

    return this.enqueue(async () => {
      this.bumpTabCleanupEpoch(tabId);
      const { state, changed } = await this.readNormalizedState();
      const activeTabs = state.activeTabs.filter(
        (entry) => entry.tabId !== tabId,
      );
      const readyTabs = state.readyTabs.filter(
        (entry) => entry.tabId !== tabId,
      );
      const readyNetworkFrames = state.readyNetworkFrames.filter(
        (entry) => entry.tabId !== tabId,
      );
      for (const entry of state.activeTabs) {
        if (entry.tabId === tabId) {
          this.bumpOriginCleanupEpoch(entry.pageOrigin);
        }
      }
      for (const entry of state.readyTabs) {
        if (entry.tabId === tabId) {
          this.bumpOriginCleanupEpoch(entry.pageOrigin);
        }
      }
      for (const entry of state.readyNetworkFrames) {
        if (entry.tabId === tabId) {
          removed?.(entry);
          this.bumpOriginCleanupEpoch(entry.pageOrigin);
        }
      }
      if (
        activeTabs.length === state.activeTabs.length &&
        readyTabs.length === state.readyTabs.length &&
        readyNetworkFrames.length === state.readyNetworkFrames.length
      ) {
        if (changed) {
          await this.writeState(state);
        }
        return state;
      }

      this.bumpTabCleanupEpoch(tabId);
      const nextState: SessionMonitoringState = {
        activeTabs,
        readyTabs,
        readyNetworkFrames,
      };
      await this.writeState(nextState);
      return nextState;
    });
  }

  public clear(): Promise<void> {
    return this.enqueue(async () => {
      let maxPriorLocalEpoch = Math.max(
        this.tabEpochBaseline,
        this.originEpochBaseline,
      );
      for (const value of this.tabCleanupEpoch.values()) {
        if (value > maxPriorLocalEpoch) {
          maxPriorLocalEpoch = value;
        }
      }
      for (const value of this.originCleanupEpoch.values()) {
        if (value > maxPriorLocalEpoch) {
          maxPriorLocalEpoch = value;
        }
      }

      const nextGlobalEpoch = this.globalClearEpoch + maxPriorLocalEpoch + 1;
      if (!Number.isSafeInteger(nextGlobalEpoch)) {
        throw new RangeError(
          "Session cleanup epoch exceeded safe integer range.",
        );
      }

      this.globalClearEpoch = nextGlobalEpoch;
      this.tabCleanupEpoch.clear();
      this.tabEpochBaseline = 0;
      this.originCleanupEpoch.clear();
      this.originEpochBaseline = 0;
      await this.writeState(createDefaultSessionState());
    });
  }
}
