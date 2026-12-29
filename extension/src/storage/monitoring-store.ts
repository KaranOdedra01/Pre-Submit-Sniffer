import { isNormalizedPageOrigin } from "../security/redaction.js";
import {
  LIMITATION_RETRY_TTL_MS,
  MAX_NETWORK_EVENT_BYTES,
  MAX_PERSISTED_STATE_BYTES,
  MAX_RECORDED_LIMITATIONS,
  MONITORING_DEFAULT_RETENTION_MS,
  MONITORING_MAX_EVENTS,
  MONITORING_MAX_FUTURE_SKEW_MS,
  MONITORING_MAX_NETWORK_EVENTS,
  type FieldEvent,
  type NetworkEvent,
  type PersistedMonitoringState,
  type RecordedLimitationEntry,
} from "../shared/types.js";
import {
  getSerializedUtf8Bytes,
  isFieldEvent,
  isLegacyPersistedMonitoringState,
  isM1PersistedMonitoringState,
  isNetworkEvent,
  isNetworkEventStructure,
  isPersistedMonitoringState,
  isSafeEventId,
  recoverPartialPersistedMonitoringState,
} from "../shared/validation.js";

export const MONITORING_STORAGE_KEY = "pss_m1_state_v1";
export const CONSENT_KEY = "pss_consent_v1";
export const RECOVERY_KEY = "pss_review_consent";

function consentOf(value: unknown) {
  if (!value || typeof value !== "object" ||
      !("globalEnabled" in value) || typeof value.globalEnabled !== "boolean" ||
      !("pausedOrigins" in value) || !Array.isArray(value.pausedOrigins)) return null;
  const pausedOrigins: string[] = [];
  for (const origin of value.pausedOrigins as unknown[]) {
    if (typeof origin !== "string" || !isNormalizedPageOrigin(origin)) return null;
    pausedOrigins.push(origin);
  }
  return { globalEnabled: value.globalEnabled, pausedOrigins };
}

const CLEAR_KEY = "pss_clear_cutoffs";
export interface StorageAreaAdapter {
  session?: Pick<StorageAreaAdapter, "get" | "set">;
  getSnapshot?(): Promise<Record<string, unknown>>;
  get(keys: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

export interface AppendEventsResult {
  readonly state: PersistedMonitoringState;
  readonly recordedCount: number;
  readonly deduplicatedCount: number;
}

export interface AppendNetworkEventsResult {
  readonly state: PersistedMonitoringState;
  readonly recordedCount: number;
  readonly deduplicatedCount: number;
  readonly droppedOversizedCount: number;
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
  getConsent?(now: number): Promise<Pick<PersistedMonitoringState, "globalEnabled" | "pausedOrigins">>;
  getState(now?: number): Promise<PersistedMonitoringState>;
  appendEvents(
    events: readonly FieldEvent[],
    now?: number,
    enforceConsent?: boolean,
  ): Promise<AppendEventsResult>;
  appendNetworkEvents?(
    events: readonly NetworkEvent[],
    now?: number,
    enforceConsent?: boolean,
  ): Promise<AppendNetworkEventsResult>;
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
    maxNetworkEvents: MONITORING_MAX_NETWORK_EVENTS,
    networkEvents: [],
    capacityEvictions: 0,
    legacyNetworkLoss: 0,
    droppedNetworkEventCount: 0,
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
    (entry) =>
      entry.timestamp >= cutoff && entry.timestamp <= maxAllowedTimestamp,
  );
}

export function pruneExpiredEvents<T extends { readonly timestamp: number }>(
  events: readonly T[],
  retentionMs: number,
  now: number,
  maxFutureSkewMs: number = MONITORING_MAX_FUTURE_SKEW_MS,
): T[] {
  const cutoff = now - retentionMs;
  const maxAllowedTimestamp = now + maxFutureSkewMs;
  return events.filter(
    (event) =>
      event.timestamp >= cutoff && event.timestamp <= maxAllowedTimestamp,
  );
}

function enforceCombinedStateByteLimit(
  candidateState: PersistedMonitoringState,
):
  | { readonly ok: true; readonly state: PersistedMonitoringState }
  | { readonly ok: false } {
  let bytes = getSerializedUtf8Bytes(candidateState);
  if (bytes <= MAX_PERSISTED_STATE_BYTES) {
    return { ok: true, state: candidateState };
  }

  const networkEvents = candidateState.networkEvents;
  let capacityEvictions = candidateState.capacityEvictions ?? 0;

  // Combined byte eviction may drop only M2 networkEvents (FIFO), never M1 events or settings.
  // Account for each removed JSON element, its comma and counter growth.
  // Avoid serializing the entire remaining history for every eviction.
  let removed = 0;
  for (const event of networkEvents) {
    removed++;
    bytes -= getSerializedUtf8Bytes(event) + (removed < networkEvents.length ? 1 : 0);
    const previousDigits = String(capacityEvictions).length;
    capacityEvictions += 1;
    bytes += String(capacityEvictions).length - previousDigits;
    if (bytes > MAX_PERSISTED_STATE_BYTES) continue;
    const state = { ...candidateState, networkEvents: networkEvents.slice(removed), capacityEvictions };
    if (getSerializedUtf8Bytes(state) <= MAX_PERSISTED_STATE_BYTES) return { ok: true, state };
  }

  return { ok: false };
}

/**
 * Enforces the combined 1 MiB limit across M1 write paths by evicting only M2
 * networkEvents first; if non-M2 state alone still exceeds the budget, clears
 * networkEvents while preserving 100% of M1 events, settings, and grants.
 */
function boundStateForM1Mutation(
  candidate: PersistedMonitoringState,
): PersistedMonitoringState {
  const bounded = enforceCombinedStateByteLimit(candidate);
  if (bounded.ok) {
    return bounded.state;
  }
  if (candidate.networkEvents.length === 0) {
    return candidate;
  }
  return {
    ...candidate,
    networkEvents: [],
    capacityEvictions:
      (candidate.capacityEvictions ?? 0) + candidate.networkEvents.length,
  };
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

const STARTUP = "pss_startup_v2";

// No origins, identifiers or evidence go to disk. If some sites were paused,
// require a global review after restart instead of forgetting a pause silently.
export async function preparePrivateSession(storage: typeof chrome.storage) {
  const { local, session } = storage;
  const keys = typeof local.getKeys === "function" ? await local.getKeys() : Object.keys(await local.get(null));
  const legacy = keys.filter(k => [MONITORING_STORAGE_KEY, CONSENT_KEY, RECOVERY_KEY].includes(k)
    || k.startsWith("protection:") || k.startsWith("fetch-rule:"));
  const saved = await local.get(STARTUP);
  const startup: unknown = saved[STARTUP];
  const review = legacy.length > 0 || (startup !== undefined &&
    (!startup || typeof startup !== "object" || !("review" in startup) || startup.review !== false));
  const hours = startup && typeof startup === "object" && "retentionMs" in startup
    ? startup.retentionMs : undefined;
  const retentionMs = typeof hours === "number" && [1, 6, 24, 168].includes(hours / 3600000)
    ? hours : MONITORING_DEFAULT_RETENTION_MS;
  if (legacy.length) {
    // Persist the stop before deleting an older profile, even if migration is interrupted.
    await local.set({ [STARTUP]: { review: true, retentionMs } });
    await local.remove(legacy);
  }
  const snapshot = await session.get([MONITORING_STORAGE_KEY, CONSENT_KEY]);
  if (legacy.length || (snapshot[MONITORING_STORAGE_KEY] === undefined && snapshot[CONSENT_KEY] === undefined)) {
    const enabled = !review;
    await session.set({
      [MONITORING_STORAGE_KEY]: { ...createDefaultMonitoringState(), globalEnabled: enabled, retentionMs },
      [CONSENT_KEY]: { globalEnabled: enabled, pausedOrigins: [] },
      [RECOVERY_KEY]: review,
    });
  }
}

export function getChromeSessionHistoryAdapter(): StorageAreaAdapter | undefined {
  const storage = (globalThis as { chrome?: { storage?: Partial<typeof chrome.storage> } }).chrome?.storage;
  if (!storage?.session || !storage.local) return undefined;
  const { session, local } = storage;
  let previous = "";
  return {
    session: { get: key => session.get(key), set: items => session.set(items) },
    getSnapshot: () => session.get([MONITORING_STORAGE_KEY, CONSENT_KEY]),
    get: key => session.get(key),
    async set(items) {
      const state = items[MONITORING_STORAGE_KEY] as PersistedMonitoringState | undefined;
      if (state) {
        const startup = {
          review: !state.globalEnabled || state.pausedOrigins.length > 0,
          retentionMs: state.retentionMs,
        };
        const next = JSON.stringify(startup);
        if (previous !== next) {
          previous = "";
          if (startup.review) await local.set({ [STARTUP]: startup });
          await session.set(items);
          if (!startup.review) await local.set({ [STARTUP]: startup });
          previous = next;
          return;
        }
      }
      await session.set(items);
    },
  };
}

export class ChromeStorageMonitoringStore implements MonitoringRepository {
  private readonly storage: StorageAreaAdapter;
  private recoveryPending = false;
  private cutoffs?: Map<string, number>;

  // Called only inside the serialized store queue. Queued content messages can
  // survive worker restarts, but cannot survive the end of the browser session.
  private async deletionCutoffs() {
    if (!this.cutoffs) {
      const saved: unknown = (await this.storage.session?.get(CLEAR_KEY))?.[CLEAR_KEY];
      const times = new Map<string, number>();
      if (saved && typeof saved === "object") {
        for (const [key, time] of Object.entries(saved)) {
          if ((key === "*" || isNormalizedPageOrigin(key)) &&
              typeof time === "number" && Number.isFinite(time)) times.set(key, time);
        }
      }
      this.cutoffs = times;
    }
    return this.cutoffs;
  }

  private async markDeletion(now: number, origin?: string) {
    const times = new Map(await this.deletionCutoffs());
    if (!origin) times.clear();
    times.set(origin ?? "*", now);
    await this.storage.session?.set({ [CLEAR_KEY]: Object.fromEntries(times) });
    this.cutoffs = times;
  }

  private async afterDeletion<T extends FieldEvent | NetworkEvent>(events: readonly T[]) {
    const times = await this.deletionCutoffs();
    return events.filter(e => e.timestamp > Math.max(times.get("*") ?? -1, times.get(e.pageOrigin) ?? -1));
  }

  public recordNetworkOmissions(origin: string, count: number, received: number) {
    return this.enqueue(async () => {
      const { state } = await this.readNormalizedState(received);
      const times = await this.deletionCutoffs();
      if (!state.globalEnabled || state.pausedOrigins.includes(origin) ||
          received <= Math.max(times.get("*") ?? -1, times.get(origin) ?? -1)) return false;
      await this.writeState(boundStateForM1Mutation({
        ...state, droppedNetworkEventCount: state.droppedNetworkEventCount + count,
      }));
      return true;
    });
  }
  private writeQueue: Promise<unknown> = Promise.resolve();
  private pendingConsent: Promise<Pick<PersistedMonitoringState, "globalEnabled" | "pausedOrigins">> | undefined;

  public constructor(storage: StorageAreaAdapter) {
    this.storage = storage;
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    this.pendingConsent = undefined;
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
    const rawMap = this.storage.getSnapshot
      ? await this.storage.getSnapshot()
      : { ...await this.storage.get(MONITORING_STORAGE_KEY), ...await this.storage.get(CONSENT_KEY) };
    const rawState = rawMap[MONITORING_STORAGE_KEY];
    const saved = rawMap[CONSENT_KEY];
    const consent = consentOf(saved);

    let baseState: PersistedMonitoringState;
    let migrated = false;

    if (isPersistedMonitoringState(rawState)) {
      baseState = rawState;
    } else if (isM1PersistedMonitoringState(rawState)) {
      baseState = {
        ...rawState,
        maxNetworkEvents: MONITORING_MAX_NETWORK_EVENTS,
        networkEvents: [],
        droppedNetworkEventCount: 0,
      };
      migrated = true;
    } else if (isLegacyPersistedMonitoringState(rawState)) {
      baseState = {
        ...rawState,
        droppedEventCount: 0,
        recordedLimitations: [],
        maxNetworkEvents: MONITORING_MAX_NETWORK_EVENTS,
        networkEvents: [],
        droppedNetworkEventCount: 0,
      };
      migrated = true;
    } else {
      const partiallyRecovered =
        recoverPartialPersistedMonitoringState(rawState);
      if (partiallyRecovered !== null) {
        baseState = partiallyRecovered;
        migrated = true;
      } else {
        const fresh = rawState === undefined && saved === undefined;
        if (!fresh) this.recoveryPending = true;
        const pauses = new Set([
          ...(consent?.pausedOrigins ?? []),
          ...(consentOf(rawState)?.pausedOrigins ?? []),
        ]);
        return {
          state: { ...createDefaultMonitoringState(), globalEnabled: fresh, pausedOrigins: [...pauses] },
          changed: !fresh,
        };
      }
    }

    // Earlier profiles combined missed requests and FIFO eviction. Preserve
    // the total separately rather than guessing how to split it.
    if (baseState.capacityEvictions === undefined) {
      baseState = { ...baseState, capacityEvictions: 0,
        legacyNetworkLoss: baseState.droppedNetworkEventCount, droppedNetworkEventCount: 0 };
      migrated = true;
    }

    // Legacy profiles migrate on first read. A disagreement must never restore
    // permission to monitor. Only an explicit user action can resume it.
    if (saved !== undefined && (!consent ||
        consent.globalEnabled !== baseState.globalEnabled ||
        JSON.stringify(consent.pausedOrigins) !== JSON.stringify(baseState.pausedOrigins))) {
      this.recoveryPending = true;
      baseState = {
        ...baseState,
        globalEnabled: false,
        pausedOrigins: [...new Set([...baseState.pausedOrigins, ...(consent?.pausedOrigins ?? [])])],
      };
      migrated = true;
    } else if (saved === undefined) {
      migrated = true;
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

    // Both the full validator and partial recovery already check structure and
    // byte size for every network event. Legacy migrations start with no events.
    const retainedNetworkEvents = pruneExpiredEvents(
      baseState.networkEvents,
      baseState.retentionMs,
      now,
    );
    const networkFifoEvicted = Math.max(
      0,
      retainedNetworkEvents.length - baseState.maxNetworkEvents,
    );
    const boundedNetworkEvents =
      networkFifoEvicted > 0
        ? retainedNetworkEvents.slice(networkFifoEvicted)
        : retainedNetworkEvents;
    const nextEvictions =
      (baseState.capacityEvictions ?? 0) + retainedEvents.length - boundedEvents.length +
      networkFifoEvicted;

    const retainedLimitations = pruneExpiredLimitations(
      baseState.recordedLimitations,
      now,
    );

    const changed =
      migrated ||
      boundedEvents.length !== baseState.events.length ||
      boundedNetworkEvents.length !== baseState.networkEvents.length ||
      nextEvictions !== baseState.capacityEvictions ||
      retainedLimitations.length !== baseState.recordedLimitations.length;

    const candidateState: PersistedMonitoringState = changed
      ? {
          ...baseState,
          events: boundedEvents,
          networkEvents: boundedNetworkEvents,
          capacityEvictions: nextEvictions,
          recordedLimitations: retainedLimitations,
        }
      : baseState;

    const byteBounded = enforceCombinedStateByteLimit(candidateState);
    if (!byteBounded.ok) {
      // Preserve M1 events/settings untouched when non-M2 state alone exceeds budget.
      if (candidateState.networkEvents.length === 0) {
        return {
          state: candidateState,
          changed,
        };
      }
      return {
        state: {
          ...candidateState,
          networkEvents: [],
          capacityEvictions:
            (candidateState.capacityEvictions ?? 0) +
            candidateState.networkEvents.length,
        },
        changed: true,
      };
    }

    return {
      state: byteBounded.state,
      changed:
        changed ||
        byteBounded.state.networkEvents.length !==
          candidateState.networkEvents.length ||
        byteBounded.state.capacityEvictions !== candidateState.capacityEvictions,
    };
  }

  private async writeState(state: PersistedMonitoringState, resumed = false): Promise<void> {
    await this.storage.set({
      [MONITORING_STORAGE_KEY]: state,
      [CONSENT_KEY]: { globalEnabled: state.globalEnabled, pausedOrigins: state.pausedOrigins },
      ...(resumed || this.recoveryPending ? { [RECOVERY_KEY]: !resumed } : {}),
    });
    this.recoveryPending = false;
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

  // Share only a concurrent lookup. Any intervening store operation separates
  // readers, and recording still checks consent inside the serialized write.
  public getConsent(now: number) {
    if (this.pendingConsent) return this.pendingConsent;
    const read = this.getState(now).then(({ globalEnabled, pausedOrigins }) =>
      ({ globalEnabled, pausedOrigins }));
    this.pendingConsent = read;
    const release = () => {
      if (this.pendingConsent === read) this.pendingConsent = undefined;
    };
    void read.then(release, release);
    return read;
  }

  public appendEvents(
    incomingEvents: readonly FieldEvent[],
    now: number = Date.now(),
    enforceConsent = false,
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

      const { state, changed } = await this.readNormalizedState(now);
      if (enforceConsent && (!state.globalEnabled ||
          incomingEvents.some((event) => state.pausedOrigins.includes(event.pageOrigin))))
        throw new Error("Monitoring paused before field recording.");
      const validIncoming = pruneExpiredEvents(
        await this.afterDeletion(incomingEvents),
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

      if (!changed && !newEvents.length) return { state, recordedCount: 0, deduplicatedCount };
      const combined = [...state.events, ...newEvents];
      const fifoBounded =
        combined.length > state.maxEvents
          ? combined.slice(combined.length - state.maxEvents)
          : combined;

      const nextState = boundStateForM1Mutation({
        ...state,
        events: fifoBounded,
        capacityEvictions: (state.capacityEvictions ?? 0) + combined.length - fifoBounded.length,
      });
      await this.writeState(nextState);

      return {
        state: nextState,
        recordedCount: newEvents.length,
        deduplicatedCount,
      };
    });
  }

  public observeExistingRequest(eventId: string, stillEnabled: () => boolean): Promise<void> {
    return this.enqueue(async () => {
      const { state } = await this.readNormalizedState(Date.now());
      const event = state.networkEvents.find((item) => item.eventId === eventId);
      if (!event || event.browserObservation || !state.globalEnabled ||
          state.pausedOrigins.includes(event.pageOrigin)) return;
      const enriched = { ...event, browserObservation: "onBeforeRequest" as const };
      if (!isNetworkEvent(enriched)) return;
      const next = { ...state, networkEvents: state.networkEvents.map(
        (item) => item === event ? enriched : item,
      ) };
      if (getSerializedUtf8Bytes(next) <= MAX_PERSISTED_STATE_BYTES && stillEnabled())
        await this.writeState(next);
    });
  }

  public appendNetworkEvents(
    incomingEvents: readonly NetworkEvent[],
    now: number = Date.now(),
    enforceConsent = false,
  ): Promise<AppendNetworkEventsResult> {
    return this.enqueue(async () => {
      if (!Number.isFinite(now)) {
        throw new Error("Invalid current timestamp.");
      }
      const maxAllowedTimestamp = now + MONITORING_MAX_FUTURE_SKEW_MS;

      const sizeCheckedIncoming: NetworkEvent[] = [];
      let droppedOversizedCount = 0;

      for (const candidate of incomingEvents) {
        if (!isNetworkEventStructure(candidate)) {
          throw new Error("Attempted to persist an invalid NetworkEvent.");
        }
        if (candidate.timestamp > maxAllowedTimestamp) {
          throw new Error(
            "Attempted to persist a NetworkEvent with an invalid future timestamp.",
          );
        }
        if (getSerializedUtf8Bytes(candidate) > MAX_NETWORK_EVENT_BYTES) {
          droppedOversizedCount += 1;
          continue;
        }
        sizeCheckedIncoming.push(candidate);
      }

      const { state, changed } = await this.readNormalizedState(now);
      if (enforceConsent && (!state.globalEnabled ||
          incomingEvents.some((event) => state.pausedOrigins.includes(event.pageOrigin))))
        throw new Error("Monitoring paused before attempt recording.");
      const validIncoming = pruneExpiredEvents(
        await this.afterDeletion(sizeCheckedIncoming),
        state.retentionMs,
        now,
      );

      const seenEventIds = new Set(
        state.networkEvents.map((event) => event.eventId),
      );
      const newEvents: NetworkEvent[] = [];
      let deduplicatedCount = 0;

      for (const event of validIncoming) {
        if (seenEventIds.has(event.eventId)) {
          deduplicatedCount += 1;
          continue;
        }
        seenEventIds.add(event.eventId);
        newEvents.push(event);
      }

      if (!changed && !newEvents.length && !droppedOversizedCount)
        return { state, recordedCount: 0, deduplicatedCount, droppedOversizedCount };
      const combined = [...state.networkEvents, ...newEvents];
      const fifoEvictedCount = Math.max(
        0,
        combined.length - state.maxNetworkEvents,
      );
      const fifoBounded =
        fifoEvictedCount > 0 ? combined.slice(fifoEvictedCount) : combined;

      const candidateState: PersistedMonitoringState = {
        ...state,
        networkEvents: fifoBounded,
        droppedNetworkEventCount: state.droppedNetworkEventCount + droppedOversizedCount,
        capacityEvictions: (state.capacityEvictions ?? 0) + fifoEvictedCount,
      };

      const byteBounded = enforceCombinedStateByteLimit(candidateState);
      if (!byteBounded.ok) {
        throw new Error(
          "Persisted monitoring state exceeds combined storage size limit.",
        );
      }

      await this.writeState(byteBounded.state);

      return {
        state: byteBounded.state,
        recordedCount: newEvents.length,
        deduplicatedCount,
        droppedOversizedCount,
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
      const nextState = boundStateForM1Mutation({
        ...state,
        droppedEventCount: state.droppedEventCount + input.droppedCount,
        recordedLimitations: [
          ...state.recordedLimitations,
          { limitationId: input.limitationId, timestamp: now },
        ],
      });
      await this.writeState(nextState);

      return {
        ok: true,
        applied: true,
        state: nextState,
        totalDroppedEventCount: nextState.droppedEventCount,
      };
    });
  }

  public setRetention(retentionMs: number): Promise<void> {
    return this.enqueue(async () => {
      const now = Date.now();
      const { state } = await this.readNormalizedState(now);
      await this.writeState({
        ...state,
        retentionMs,
        events: state.events.filter((e) => now - e.timestamp <= retentionMs),
        networkEvents: state.networkEvents.filter(
          (e) => now - e.timestamp <= retentionMs,
        ),
      });
    });
  }

  public setGlobalEnabled(
    enabled: boolean,
    now: number = Date.now(),
  ): Promise<PersistedMonitoringState> {
    return this.enqueue(async () => {
      const { state } = await this.readNormalizedState(now);
      const nextState = boundStateForM1Mutation({
        ...state,
        globalEnabled: enabled,
      });
      await this.writeState(nextState, enabled);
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

      const nextState = boundStateForM1Mutation({
        ...state,
        pausedOrigins: [...pausedSet],
      });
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
      const { state, changed } = await this.readNormalizedState(now);
      if (!changed && normalized.length === state.authorizedOrigins.length &&
          normalized.every((origin, index) => origin === state.authorizedOrigins[index])) return state;
      const nextState = boundStateForM1Mutation({ ...state, authorizedOrigins: normalized });
      await this.writeState(nextState);
      return nextState;
    });
  }

  public clearAllHistory(
    now: number = Date.now(),
  ): Promise<ClearHistoryResult> {
    return this.enqueue(async () => {
      const { state } = await this.readNormalizedState(now);
      await this.markDeletion(now);
      const removedCount = state.events.length + state.networkEvents.length;
      const nextState = boundStateForM1Mutation({
        ...state,
        events: [],
        droppedEventCount: 0,
        capacityEvictions: 0,
        legacyNetworkLoss: 0,
        networkEvents: [],
        droppedNetworkEventCount: 0,
      });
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
      await this.markDeletion(now, pageOrigin);
      const remaining = state.events.filter(
        (event) => event.pageOrigin !== pageOrigin,
      );
      const remainingNetwork = state.networkEvents.filter(
        (event) => event.pageOrigin !== pageOrigin,
      );
      const removedCount =
        state.events.length -
        remaining.length +
        (state.networkEvents.length - remainingNetwork.length);
      const nextState = boundStateForM1Mutation({
        ...state,
        events: remaining,
        networkEvents: remainingNetwork,
      });
      await this.writeState(nextState);
      return { state: nextState, removedCount };
    });
  }
}
