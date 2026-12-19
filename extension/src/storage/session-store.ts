import { isNormalizedPageOrigin } from "../security/redaction.js";
import type {
  SessionMonitoringState,
  TemporaryTabAuthorization,
} from "../shared/types.js";
import {
  isLegacySessionMonitoringState,
  isSessionMonitoringState,
} from "../shared/validation.js";
import type { StorageAreaAdapter } from "./monitoring-store.js";

export const SESSION_STORAGE_KEY = "pss_m1_session_v1";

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
  removeReadyTab(tabId: number): Promise<SessionMonitoringState>;
  removeReadyTabForOrigin?(
    tabId: number,
    pageOrigin: string,
  ): Promise<SessionMonitoringState>;
  reconcileUrlOrigin(
    tabId: number,
    nextOrigin: string,
  ): Promise<SessionMonitoringState>;
  removeTab(tabId: number): Promise<SessionMonitoringState>;
  clear(): Promise<void>;
}

export function createDefaultSessionState(): SessionMonitoringState {
  return {
    activeTabs: [],
    readyTabs: [],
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

export class ChromeSessionMonitoringStore
  implements SessionMonitoringRepository
{
  private readonly storage: StorageAreaAdapter;
  private writeQueue: Promise<unknown> = Promise.resolve();
  private readonly tabCleanupEpoch = new Map<number, number>();
  private globalClearEpoch = 0;

  public constructor(storage: StorageAreaAdapter) {
    this.storage = storage;
  }

  public getTabCleanupEpoch(tabId: number): number {
    return this.globalClearEpoch + (this.tabCleanupEpoch.get(tabId) ?? 0);
  }

  private bumpTabCleanupEpoch(tabId: number): void {
    this.tabCleanupEpoch.set(tabId, (this.tabCleanupEpoch.get(tabId) ?? 0) + 1);
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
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
    } else if (isLegacySessionMonitoringState(rawState)) {
      baseState = {
        activeTabs: rawState.activeTabs,
        readyTabs: [],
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
    const changed =
      migrated ||
      deduplicatedActive.length !== baseState.activeTabs.length ||
      deduplicatedReady.length !== baseState.readyTabs.length;

    return {
      state: changed
        ? { activeTabs: deduplicatedActive, readyTabs: deduplicatedReady }
        : baseState,
      changed,
    };
  }

  private async writeState(state: SessionMonitoringState): Promise<void> {
    await this.storage.set({ [SESSION_STORAGE_KEY]: state });
  }

  public getState(): Promise<SessionMonitoringState> {
    return this.enqueue(async () => {
      const { state, changed } = await this.readNormalizedState();
      if (changed) {
        await this.writeState(state);
      }
      return state;
    });
  }

  public hasActiveTab(tabId: number, pageOrigin: string): Promise<boolean> {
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
      return state.activeTabs.some(
        (entry) => entry.tabId === tabId && entry.pageOrigin === pageOrigin,
      );
    });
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
      if (
        activeTabs.length === state.activeTabs.length &&
        readyTabs.length === state.readyTabs.length
      ) {
        if (changed) {
          await this.writeState(state);
        }
        return state;
      }

      this.bumpTabCleanupEpoch(tabId);
      const nextState: SessionMonitoringState = { activeTabs, readyTabs };
      await this.writeState(nextState);
      return nextState;
    });
  }

  public removeTab(tabId: number): Promise<SessionMonitoringState> {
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
      if (
        activeTabs.length === state.activeTabs.length &&
        readyTabs.length === state.readyTabs.length
      ) {
        if (changed) {
          await this.writeState(state);
        }
        return state;
      }

      this.bumpTabCleanupEpoch(tabId);
      const nextState: SessionMonitoringState = { activeTabs, readyTabs };
      await this.writeState(nextState);
      return nextState;
    });
  }

  public clear(): Promise<void> {
    return this.enqueue(async () => {
      this.globalClearEpoch += 1;
      await this.writeState(createDefaultSessionState());
    });
  }
}
