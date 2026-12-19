import { isNormalizedPageOrigin } from "../security/redaction.js";
import {
  LIMITATION_RETRY_TTL_MS,
  MAX_RECORDED_LIMITATIONS,
  MONITORING_DEFAULT_RETENTION_MS,
  MONITORING_MAX_EVENTS,
  MONITORING_MAX_FUTURE_SKEW_MS,
  type FieldEvent,
  type PersistedMonitoringState,
  type RecordedLimitationEntry,
} from "../shared/types.js";
import {
  isFieldEvent,
  isLegacyPersistedMonitoringState,
  isPersistedMonitoringState,
  isSafeEventId,
} from "../shared/validation.js";

export const MONITORING_STORAGE_KEY = "pss_m1_state_v1";

export interface StorageAreaAdapter {
  get(keys: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

export interface AppendEventsResult {
  readonly state: PersistedMonitoringState;
  readonly recordedCount: number;
  readonly deduplicatedCount: number;
}

export interface ClearHistoryResult {
  readonly state: PersistedMonitoringState;
  readonly removedCount: number;
}

export interface RecordLimitationInput {
  readonly limitationId: string;
  readonly droppedCount: number;
  readonly clientTimestamp: number;
}

export type RecordLimitationResult =
  | {
      readonly ok: true;
      readonly applied: boolean;
      readonly state: PersistedMonitoringState;
      readonly totalDroppedEventCount: number;
    }
  | {
      readonly ok: false;
      readonly errorCode: "INVALID_REQUEST" | "INTERNAL_ERROR";
      readonly message: string;
    };

export interface MonitoringRepository {
  getState(now?: number): Promise<PersistedMonitoringState>;
  appendEvents(
    events: readonly FieldEvent[],
    now?: number,
  ): Promise<AppendEventsResult>;
  recordLimitation(
    input: RecordLimitationInput,
    now?: number,
  ): Promise<RecordLimitationResult>;
  setGlobalEnabled(
    enabled: boolean,
    now?: number,
  ): Promise<PersistedMonitoringState>;
  setOriginPaused(
    pageOrigin: string,
    paused: boolean,
    now?: number,
  ): Promise<PersistedMonitoringState>;
  syncAuthorizedOrigins(
    origins: readonly string[],
    now?: number,
  ): Promise<PersistedMonitoringState>;
  clearAllHistory(now?: number): Promise<ClearHistoryResult>;
  clearOriginHistory(
    pageOrigin: string,
    now?: number,
  ): Promise<ClearHistoryResult>;
}

export function createDefaultMonitoringState(): PersistedMonitoringState {
  return {
    schemaVersion: 1,
    globalEnabled: true,
    pausedOrigins: [],
    authorizedOrigins: [],
    retentionMs: MONITORING_DEFAULT_RETENTION_MS,
    maxEvents: MONITORING_MAX_EVENTS,
    events: [],
    droppedEventCount: 0,
    recordedLimitations: [],
  };
}

export function pruneExpiredLimitations(
  entries: readonly RecordedLimitationEntry[],
  now: number,
  ttlMs: number = LIMITATION_RETRY_TTL_MS,
  maxFutureSkewMs: number = MONITORING_MAX_FUTURE_SKEW_MS,
): RecordedLimitationEntry[] {
  const cutoff = now - ttlMs;
  const maxAllowedTimestamp = now + maxFutureSkewMs;
  return entries.filter(
    (entry) => entry.timestamp >= cutoff && entry.timestamp <= maxAllowedTimestamp,
  );
}

export function pruneExpiredEvents(
  events: readonly FieldEvent[],
  retentionMs: number,
  now: number,
  maxFutureSkewMs: number = MONITORING_MAX_FUTURE_SKEW_MS,
): FieldEvent[] {
  const cutoff = now - retentionMs;
  const maxAllowedTimestamp = now + maxFutureSkewMs;
  return events.filter(
    (event) =>
      event.timestamp >= cutoff && event.timestamp <= maxAllowedTimestamp,
  );
}

function deduplicateOrigins(origins: readonly string[]): string[] {
  const unique = new Set<string>();
  for (const origin of origins) {
    if (!isNormalizedPageOrigin(origin)) {
      throw new Error("Invalid normalized pageOrigin.");
    }
    unique.add(origin);
  }
  return [...unique];
}

export function getChromeLocalStorageAdapter(): StorageAreaAdapter | undefined {
  const globalWithChrome = globalThis as { readonly chrome?: typeof chrome };
  const storage = globalWithChrome.chrome?.storage;
  if (!storage) {
    return undefined;
  }
  const local = storage.local;
  return {
    get: (key: string) => local.get(key),
    set: (items: Record<string, unknown>) => local.set(items),
  };
}

export class ChromeStorageMonitoringStore implements MonitoringRepository {
  private readonly storage: StorageAreaAdapter;
  private writeQueue: Promise<unknown> = Promise.resolve();

  public constructor(storage: StorageAreaAdapter) {
    this.storage = storage;
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.writeQueue.then(operation, operation);
    this.writeQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private async readNormalizedState(
    now: number,
  ): Promise<{ state: PersistedMonitoringState; changed: boolean }> {
    const rawMap = await this.storage.get(MONITORING_STORAGE_KEY);
    const rawState = rawMap[MONITORING_STORAGE_KEY];

    let baseState: PersistedMonitoringState;
    let migrated = false;

    if (isPersistedMonitoringState(rawState)) {
      baseState = rawState;
    } else if (isLegacyPersistedMonitoringState(rawState)) {
      baseState = {
        ...rawState,
        droppedEventCount: 0,
        recordedLimitations: [],
      };
      migrated = true;
    } else {
      return {
        state: createDefaultMonitoringState(),
        changed: rawState !== undefined,
      };
    }

    const retainedEvents = pruneExpiredEvents(
      baseState.events,
      baseState.retentionMs,
      now,
    );
    const boundedEvents =
      retainedEvents.length > baseState.maxEvents
        ? retainedEvents.slice(retainedEvents.length - baseState.maxEvents)
        : retainedEvents;

    const retainedLimitations = pruneExpiredLimitations(
      baseState.recordedLimitations,
      now,
    );

    const changed =
      migrated ||
      boundedEvents.length !== baseState.events.length ||
      retainedLimitations.length !== baseState.recordedLimitations.length;

    return {
      state: changed
        ? {
            ...baseState,
            events: boundedEvents,
            recordedLimitations: retainedLimitations,
          }
        : baseState,
      changed,
    };
  }

  private async writeState(state: PersistedMonitoringState): Promise<void> {
    await this.storage.set({ [MONITORING_STORAGE_KEY]: state });
  }

  public getState(now: number = Date.now()): Promise<PersistedMonitoringState> {
    return this.enqueue(async () => {
      const { state, changed } = await this.readNormalizedState(now);
      if (changed) {
        await this.writeState(state);
      }
      return state;
    });
  }

  public appendEvents(
    incomingEvents: readonly FieldEvent[],
    now: number = Date.now(),
  ): Promise<AppendEventsResult> {
    return this.enqueue(async () => {
      if (!Number.isFinite(now)) {
        throw new Error("Invalid current timestamp.");
      }
      const maxAllowedTimestamp = now + MONITORING_MAX_FUTURE_SKEW_MS;

      for (const candidate of incomingEvents) {
        if (!isFieldEvent(candidate)) {
          throw new Error("Attempted to persist an invalid FieldEvent.");
        }
        if (candidate.timestamp > maxAllowedTimestamp) {
          throw new Error(
            "Attempted to persist a FieldEvent with an invalid future timestamp.",
          );
        }
      }

      const { state } = await this.readNormalizedState(now);
      const validIncoming = pruneExpiredEvents(
        incomingEvents,
        state.retentionMs,
        now,
      );

      const seenEventIds = new Set(state.events.map((event) => event.eventId));
      const newEvents: FieldEvent[] = [];
      let deduplicatedCount = 0;

      for (const event of validIncoming) {
        if (seenEventIds.has(event.eventId)) {
          deduplicatedCount += 1;
          continue;
        }
        seenEventIds.add(event.eventId);
        newEvents.push(event);
      }

      const combined = [...state.events, ...newEvents];
      const fifoBounded =
        combined.length > state.maxEvents
          ? combined.slice(combined.length - state.maxEvents)
          : combined;

      const nextState: PersistedMonitoringState = {
        ...state,
        events: fifoBounded,
      };
      await this.writeState(nextState);

      return {
        state: nextState,
        recordedCount: newEvents.length,
        deduplicatedCount,
      };
    });
  }

  public recordLimitation(
    input: RecordLimitationInput,
    now: number = Date.now(),
  ): Promise<RecordLimitationResult> {
    return this.enqueue(async () => {
      if (
        !isSafeEventId(input.limitationId) ||
        !Number.isInteger(input.droppedCount) ||
        input.droppedCount < 1 ||
        typeof input.clientTimestamp !== "number" ||
        !Number.isFinite(input.clientTimestamp) ||
        input.clientTimestamp < 0
      ) {
        return {
          ok: false,
          errorCode: "INVALID_REQUEST",
          message: "Invalid limitation report payload.",
        };
      }

      if (!Number.isFinite(now)) {
        return {
          ok: false,
          errorCode: "INTERNAL_ERROR",
          message: "Invalid service-worker reference timestamp.",
        };
      }

      const { state, changed } = await this.readNormalizedState(now);

      // Step 3: Reject invalid future timestamps for all requests including duplicates.
      if (input.clientTimestamp > now + MONITORING_MAX_FUTURE_SKEW_MS) {
        if (changed) {
          await this.writeState(state);
        }
        return {
          ok: false,
          errorCode: "INVALID_REQUEST",
          message: "Limitation timestamp exceeds allowed clock skew.",
        };
      }

      // Step 4: Return idempotent duplicate ack even if original client timestamp aged beyond TTL.
      const existing = state.recordedLimitations.some(
        (entry) => entry.limitationId === input.limitationId,
      );
      if (existing) {
        if (changed) {
          await this.writeState(state);
        }
        return {
          ok: true,
          applied: false,
          state,
          totalDroppedEventCount: state.droppedEventCount,
        };
      }

      // Step 5: Only for previously unseen IDs, reject stale client timestamps.
      if (input.clientTimestamp < now - LIMITATION_RETRY_TTL_MS) {
        if (changed) {
          await this.writeState(state);
        }
        return {
          ok: false,
          errorCode: "INVALID_REQUEST",
          message: "Limitation timestamp is stale.",
        };
      }

      // Step 6: Fail safely if deduplication capacity is exhausted without evicting unexpired IDs.
      if (state.recordedLimitations.length >= MAX_RECORDED_LIMITATIONS) {
        if (changed) {
          await this.writeState(state);
        }
        return {
          ok: false,
          errorCode: "INTERNAL_ERROR",
          message: "Limitation deduplication capacity reached.",
        };
      }

      // Step 7: Record using authoritative service-worker timestamp (now) and increment once.
      const nextState: PersistedMonitoringState = {
        ...state,
        droppedEventCount: state.droppedEventCount + input.droppedCount,
        recordedLimitations: [
          ...state.recordedLimitations,
          { limitationId: input.limitationId, timestamp: now },
        ],
      };
      await this.writeState(nextState);

      return {
        ok: true,
        applied: true,
        state: nextState,
        totalDroppedEventCount: nextState.droppedEventCount,
      };
    });
  }

  public setGlobalEnabled(
    enabled: boolean,
    now: number = Date.now(),
  ): Promise<PersistedMonitoringState> {
    return this.enqueue(async () => {
      const { state } = await this.readNormalizedState(now);
      const nextState: PersistedMonitoringState = {
        ...state,
        globalEnabled: enabled,
      };
      await this.writeState(nextState);
      return nextState;
    });
  }

  public setOriginPaused(
    pageOrigin: string,
    paused: boolean,
    now: number = Date.now(),
  ): Promise<PersistedMonitoringState> {
    if (!isNormalizedPageOrigin(pageOrigin)) {
      return Promise.reject(new Error("Invalid normalized pageOrigin."));
    }

    return this.enqueue(async () => {
      const { state } = await this.readNormalizedState(now);
      const pausedSet = new Set(state.pausedOrigins);
      if (paused) {
        pausedSet.add(pageOrigin);
      } else {
        pausedSet.delete(pageOrigin);
      }

      const nextState: PersistedMonitoringState = {
        ...state,
        pausedOrigins: [...pausedSet],
      };
      await this.writeState(nextState);
      return nextState;
    });
  }

  public syncAuthorizedOrigins(
    origins: readonly string[],
    now: number = Date.now(),
  ): Promise<PersistedMonitoringState> {
    let normalized: string[];
    try {
      normalized = deduplicateOrigins(origins);
    } catch (error: unknown) {
      return Promise.reject(
        error instanceof Error ? error : new Error("Invalid origin list."),
      );
    }

    return this.enqueue(async () => {
      const { state } = await this.readNormalizedState(now);
      const nextState: PersistedMonitoringState = {
        ...state,
        authorizedOrigins: normalized,
      };
      await this.writeState(nextState);
      return nextState;
    });
  }

  public clearAllHistory(
    now: number = Date.now(),
  ): Promise<ClearHistoryResult> {
    return this.enqueue(async () => {
      const { state } = await this.readNormalizedState(now);
      const removedCount = state.events.length;
      const nextState: PersistedMonitoringState = {
        ...state,
        events: [],
        droppedEventCount: 0,
      };
      await this.writeState(nextState);
      return { state: nextState, removedCount };
    });
  }

  public clearOriginHistory(
    pageOrigin: string,
    now: number = Date.now(),
  ): Promise<ClearHistoryResult> {
    if (!isNormalizedPageOrigin(pageOrigin)) {
      return Promise.reject(new Error("Invalid normalized pageOrigin."));
    }

    return this.enqueue(async () => {
      const { state } = await this.readNormalizedState(now);
      const remaining = state.events.filter(
        (event) => event.pageOrigin !== pageOrigin,
      );
      const removedCount = state.events.length - remaining.length;
      const nextState: PersistedMonitoringState = {
        ...state,
        events: remaining,
      };
      await this.writeState(nextState);
      return { state: nextState, removedCount };
    });
  }
}
