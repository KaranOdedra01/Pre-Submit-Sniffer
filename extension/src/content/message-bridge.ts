import {
  CONTENT_QUEUE_MAX_SIZE,
  MIN_BATCH_ATTEMPT_BUDGET_MS,
  MONITORING_BATCH_MAX_SIZE,
  PAGEHIDE_FLUSH_BUDGET_MS,
  type ContentFieldInteraction,
  type MonitoringRuntimeRequest,
} from "../shared/types.js";
import { isMonitoringRuntimeResponse } from "../shared/validation.js";

const MICRO_BATCH_DELAY_MS = 150;
const MAX_DELIVERY_ATTEMPTS = 3;
const RETRY_BACKOFF_MS = [200, 600, 1500] as const;

type LimitationBatch = Extract<
  MonitoringRuntimeRequest,
  { readonly type: "RECORD_MONITORING_LIMITATION" }
>;

export interface MessageBridgeTransport {
  sendMessage(message: unknown): Promise<unknown>;
  now?: () => number;
  createId?: () => string;
}

export interface PageHideFlushResult {
  readonly acknowledgedCount: number;
  readonly undeliveredCount: number;
  readonly limitationUndelivered: boolean;
}

export interface MessageBridgeDiagnostics {
  readonly queuedCount: number;
  readonly inFlightCount: number;
  readonly acknowledgedCount: number;
  readonly undeliveredCount: number;
  readonly limitationUndelivered: boolean;
  readonly degraded: boolean;
  readonly stopped: boolean;
}

function defaultCreateSafeId(): string {
  if (
    typeof globalThis.crypto !== "undefined" &&
    typeof globalThis.crypto.randomUUID === "function"
  ) {
    return globalThis.crypto.randomUUID();
  }
  const rand = Math.random().toString(36).slice(2, 12);
  return `id_${String(Date.now())}_${rand}`;
}

function isContextInvalidatedError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  return error.message.includes("Extension context invalidated");
}

function raceWithTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
): Promise<{ readonly timedOut: false; readonly value: T } | { readonly timedOut: true }> {
  if (timeoutMs <= 0) {
    return Promise.resolve({ timedOut: true });
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      resolve({ timedOut: true });
    }, timeoutMs);

    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve({ timedOut: false, value });
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(
          error instanceof Error ? error : new Error("Transport call failed."),
        );
      },
    );
  });
}

export class ContentMessageBridge {
  private readonly transport: MessageBridgeTransport;
  private readonly onStopRequested: () => void;
  private readonly now: () => number;
  private readonly createId: () => string;

  private inFlightBatch: readonly ContentFieldInteraction[] | null = null;
  private inFlightPromise: Promise<unknown> | null = null;
  private unsentQueue: ContentFieldInteraction[] = [];

  private inFlightLimitation: LimitationBatch | null = null;
  private inFlightLimitationPromise: Promise<unknown> | null = null;
  private unsentDroppedDelta = 0;

  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private retrySleepCancel: (() => void) | null = null;
  private flushLoopPromise: Promise<void> | null = null;
  private limitationLoopPromise: Promise<void> | null = null;

  private stopped = false;
  private degraded = false;
  private pageHiding = false;

  private acknowledgedCount = 0;
  private undeliveredCount = 0;
  private limitationUndelivered = false;

  public constructor(
    transport: MessageBridgeTransport,
    onStopRequested: () => void,
  ) {
    this.transport = transport;
    this.onStopRequested = onStopRequested;
    this.now = transport.now ?? Date.now;
    this.createId = transport.createId ?? defaultCreateSafeId;
  }

  // Chrome can throw synchronously when an open tab outlives the extension.
  // Preserve immediate dispatch, including during pagehide, and let the
  // existing delivery handlers process both kinds of failure.
  private send(message: unknown): Promise<unknown> {
    try {
      return this.transport.sendMessage(message);
    } catch (error: unknown) {
      return Promise.reject(
        error instanceof Error ? error : new Error("Transport call failed."),
      );
    }
  }

  private isHalted(): boolean {
    return this.stopped || this.pageHiding;
  }

  private isStopped(): boolean {
    return this.stopped;
  }

  public getDiagnostics(): MessageBridgeDiagnostics {
    return {
      queuedCount: this.unsentQueue.length,
      inFlightCount: this.inFlightBatch?.length ?? 0,
      acknowledgedCount: this.acknowledgedCount,
      undeliveredCount: this.undeliveredCount,
      limitationUndelivered: this.limitationUndelivered,
      degraded: this.degraded,
      stopped: this.stopped,
    };
  }

  public enqueueInteraction(interaction: ContentFieldInteraction): void {
    if (this.stopped || this.degraded || this.pageHiding) {
      return;
    }

    const totalCount =
      (this.inFlightBatch?.length ?? 0) + this.unsentQueue.length;
    if (totalCount >= CONTENT_QUEUE_MAX_SIZE) {
      if (this.inFlightBatch === null && this.flushLoopPromise === null) {
        void this.triggerFlush();
      }

      // Overflow may shed only an unsent queued event; inFlightBatch stays immutable.
      if (this.unsentQueue.length > 0) {
        this.unsentQueue.shift();
        this.unsentDroppedDelta += 1;
        void this.triggerLimitationFlush();
      }
    }

    this.unsentQueue.push(interaction);

    if (
      interaction.eventType === "blur" ||
      interaction.eventType === "change" ||
      interaction.eventType === "submit" ||
      this.unsentQueue.length >= MONITORING_BATCH_MAX_SIZE
    ) {
      void this.triggerFlush();
    } else if (this.flushTimer === null) {
      this.flushTimer = setTimeout(() => {
        this.flushTimer = null;
        void this.triggerFlush();
      }, MICRO_BATCH_DELAY_MS);
    }
  }

  public triggerFlush(): Promise<void> {
    if (this.stopped || this.degraded || this.pageHiding) {
      return Promise.resolve();
    }

    if (this.flushTimer !== null) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }

    if (this.flushLoopPromise !== null) {
      return this.flushLoopPromise;
    }

    this.flushLoopPromise = this.runBatchFlushLoop().finally(() => {
      this.flushLoopPromise = null;
    });
    return this.flushLoopPromise;
  }

  private triggerLimitationFlush(): Promise<void> {
    if (this.stopped || this.degraded || this.pageHiding) {
      return Promise.resolve();
    }

    if (this.limitationLoopPromise !== null) {
      return this.limitationLoopPromise;
    }

    this.limitationLoopPromise = this.runLimitationFlushLoop().finally(() => {
      this.limitationLoopPromise = null;
    });
    return this.limitationLoopPromise;
  }

  private sleepBackoff(ms: number): Promise<boolean> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.retrySleepCancel = null;
        resolve(true);
      }, ms);
      this.retrySleepCancel = () => {
        clearTimeout(timer);
        this.retrySleepCancel = null;
        resolve(false);
      };
    });
  }

  private notifyStoppedToWorker(): void {
    void this.send({ type: "FIELD_MONITOR_STOPPED" }).catch(() => undefined);
  }

  private abortForUnauthorizedOrInvalidated(): void {
    this.stopped = true;
    this.inFlightBatch = null;
    this.inFlightPromise = null;
    this.unsentQueue = [];
    this.inFlightLimitation = null;
    this.inFlightLimitationPromise = null;
    this.unsentDroppedDelta = 0;
    if (this.flushTimer !== null) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    this.retrySleepCancel?.();
    this.onStopRequested();
  }

  private async runBatchFlushLoop(): Promise<void> {
    while (
      !this.stopped &&
      !this.degraded &&
      !this.pageHiding &&
      this.inFlightBatch === null &&
      this.unsentQueue.length > 0
    ) {
      const batch = Object.freeze(
        this.unsentQueue.splice(0, MONITORING_BATCH_MAX_SIZE),
      );
      this.inFlightBatch = batch;

      let delivered = false;
      for (let attempt = 0; attempt < MAX_DELIVERY_ATTEMPTS; attempt += 1) {
        if (this.isHalted()) {
          return;
        }

        const payload = {
          type: "RECORD_FIELD_INTERACTIONS" as const,
          interactions: batch,
        };
        const sendPromise = this.send(payload);
        this.inFlightPromise = sendPromise;

        try {
          const rawResponse = await sendPromise;
          if (this.isHalted()) {
            // Ownership of inFlightBatch transfers exclusively to flushOnPageHide()
            // during pagehide, or is cancelled on teardown.
            return;
          }

          if (isMonitoringRuntimeResponse(rawResponse)) {
            if (rawResponse.ok && rawResponse.kind === "EVENTS_RECORDED") {
              this.acknowledgedCount += batch.length;
              this.inFlightBatch = null;
              this.inFlightPromise = null;
              delivered = true;
              break;
            }
            if (!rawResponse.ok && rawResponse.errorCode === "INVALID_REQUEST") {
              this.notifyStoppedToWorker();
              this.abortForUnauthorizedOrInvalidated();
              return;
            }
          }
        } catch (error: unknown) {
          if (isContextInvalidatedError(error)) {
            this.abortForUnauthorizedOrInvalidated();
            return;
          }
        }

        if (this.inFlightPromise === sendPromise) {
          this.inFlightPromise = null;
        }

        if (attempt + 1 < MAX_DELIVERY_ATTEMPTS) {
          const backoffMs = RETRY_BACKOFF_MS[attempt] ?? 1500;
          const completedSleep = await this.sleepBackoff(backoffMs);
          if (!completedSleep || this.isHalted()) {
            return;
          }
        }
      }

      if (!delivered && !this.isHalted()) {
        this.undeliveredCount += batch.length + this.unsentQueue.length;
        this.inFlightBatch = null;
        this.inFlightPromise = null;
        this.unsentQueue = [];
        this.degraded = true;
        this.notifyStoppedToWorker();
        this.onStopRequested();
        return;
      }
    }
  }

  private async runLimitationFlushLoop(): Promise<void> {
    while (
      !this.stopped &&
      !this.degraded &&
      !this.pageHiding &&
      this.inFlightLimitation === null &&
      this.unsentDroppedDelta > 0
    ) {
      const report: LimitationBatch = Object.freeze({
        type: "RECORD_MONITORING_LIMITATION",
        limitationId: this.createId(),
        limitation: "event_queue_overflow",
        droppedCount: this.unsentDroppedDelta,
        timestamp: this.now(),
      });
      this.unsentDroppedDelta = 0;
      this.inFlightLimitation = report;

      let delivered = false;
      for (let attempt = 0; attempt < MAX_DELIVERY_ATTEMPTS; attempt += 1) {
        if (this.isHalted()) {
          return;
        }

        const sendPromise = this.send(report);
        this.inFlightLimitationPromise = sendPromise;

        try {
          const rawResponse = await sendPromise;
          if (this.isHalted()) {
            // Ownership of inFlightLimitation transfers exclusively to flushOnPageHide()
            // during pagehide, or is cancelled on teardown.
            return;
          }

          if (isMonitoringRuntimeResponse(rawResponse)) {
            if (
              rawResponse.ok &&
              rawResponse.kind === "LIMITATION_RECORDED"
            ) {
              this.inFlightLimitation = null;
              this.inFlightLimitationPromise = null;
              delivered = true;
              break;
            }
            if (!rawResponse.ok && rawResponse.errorCode === "INVALID_REQUEST") {
              this.notifyStoppedToWorker();
              this.abortForUnauthorizedOrInvalidated();
              return;
            }
          }
        } catch (error: unknown) {
          if (isContextInvalidatedError(error)) {
            this.abortForUnauthorizedOrInvalidated();
            return;
          }
        }

        if (this.inFlightLimitationPromise === sendPromise) {
          this.inFlightLimitationPromise = null;
        }

        if (attempt + 1 < MAX_DELIVERY_ATTEMPTS) {
          const backoffMs = RETRY_BACKOFF_MS[attempt] ?? 1500;
          const completedSleep = await this.sleepBackoff(backoffMs);
          if (!completedSleep || this.isHalted()) {
            return;
          }
        }
      }

      if (!delivered && !this.isHalted()) {
        this.limitationUndelivered = true;
        this.inFlightLimitation = null;
        this.inFlightLimitationPromise = null;
        this.degraded = true;
        this.notifyStoppedToWorker();
        this.onStopRequested();
        return;
      }
    }
  }

  public async flushOnPageHide(): Promise<PageHideFlushResult> {
    if (this.stopped) {
      return {
        acknowledgedCount: this.acknowledgedCount,
        undeliveredCount: this.undeliveredCount,
        limitationUndelivered: this.limitationUndelivered,
      };
    }

    this.pageHiding = true;
    if (this.flushTimer !== null) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    this.retrySleepCancel?.();

    const deadline = this.now() + PAGEHIDE_FLUSH_BUDGET_MS;
    let haltFurtherBatches = false;

    // Step A: Preserve and await/attempt any existing immutable inFlightBatch before deadline.
    if (this.inFlightBatch !== null) {
      const existingBatch = this.inFlightBatch;
      const remaining = deadline - this.now();
      const canSendNow =
        this.inFlightPromise !== null
          ? remaining > 0
          : remaining >= MIN_BATCH_ATTEMPT_BUDGET_MS;

      if (canSendNow) {
        const existingPromise =
          this.inFlightPromise ??
          this.send({
            type: "RECORD_FIELD_INTERACTIONS",
            interactions: existingBatch,
          });
        this.inFlightPromise = existingPromise;

        try {
          const outcome = await raceWithTimeout(existingPromise, remaining);
          if (
            !outcome.timedOut &&
            isMonitoringRuntimeResponse(outcome.value) &&
            outcome.value.ok &&
            outcome.value.kind === "EVENTS_RECORDED"
          ) {
            this.acknowledgedCount += existingBatch.length;
            this.inFlightBatch = null;
            this.inFlightPromise = null;
          } else {
            this.undeliveredCount +=
              existingBatch.length + this.unsentQueue.length;
            this.inFlightBatch = null;
            this.inFlightPromise = null;
            this.unsentQueue = [];
            haltFurtherBatches = true;
          }
        } catch {
          this.undeliveredCount +=
            existingBatch.length + this.unsentQueue.length;
          this.inFlightBatch = null;
          this.inFlightPromise = null;
          this.unsentQueue = [];
          haltFurtherBatches = true;
        }
      } else {
        this.undeliveredCount += existingBatch.length + this.unsentQueue.length;
        this.inFlightBatch = null;
        this.inFlightPromise = null;
        this.unsentQueue = [];
        haltFurtherBatches = true;
      }
    }

    // Step B: Process remaining unsentQueue batches sequentially while >= 25ms remains.
    while (
      !haltFurtherBatches &&
      !this.isStopped() &&
      this.unsentQueue.length > 0 &&
      deadline - this.now() >= MIN_BATCH_ATTEMPT_BUDGET_MS
    ) {
      const remaining = deadline - this.now();
      const batch = Object.freeze(
        this.unsentQueue.splice(0, MONITORING_BATCH_MAX_SIZE),
      );
      this.inFlightBatch = batch;

      const sendPromise = this.send({
        type: "RECORD_FIELD_INTERACTIONS",
        interactions: batch,
      });
      this.inFlightPromise = sendPromise;

      try {
        const outcome = await raceWithTimeout(sendPromise, remaining);
        if (
          !outcome.timedOut &&
          isMonitoringRuntimeResponse(outcome.value) &&
          outcome.value.ok &&
          outcome.value.kind === "EVENTS_RECORDED"
        ) {
          this.acknowledgedCount += batch.length;
          this.inFlightBatch = null;
          this.inFlightPromise = null;
        } else {
          this.undeliveredCount += batch.length + this.unsentQueue.length;
          this.inFlightBatch = null;
          this.inFlightPromise = null;
          this.unsentQueue = [];
          haltFurtherBatches = true;
          break;
        }
      } catch {
        this.undeliveredCount += batch.length + this.unsentQueue.length;
        this.inFlightBatch = null;
        this.inFlightPromise = null;
        this.unsentQueue = [];
        haltFurtherBatches = true;
        break;
      }
    }

    // Mark any leftover unsent items as potentially undelivered if budget exhausted.
    if (this.unsentQueue.length > 0) {
      this.undeliveredCount += this.unsentQueue.length;
      this.unsentQueue = [];
    }

    // Step C.1: Preserve any existing immutable inFlightLimitation report without
    // discarding newer unsentDroppedDelta counts.
    if (this.inFlightLimitation !== null) {
      const existingReport = this.inFlightLimitation;
      const remainingLimitation = deadline - this.now();
      const canFinishExisting =
        this.inFlightLimitationPromise !== null
          ? remainingLimitation > 0
          : remainingLimitation >= MIN_BATCH_ATTEMPT_BUDGET_MS;

      if (canFinishExisting) {
        const sendPromise =
          this.inFlightLimitationPromise ??
          this.send(existingReport);
        this.inFlightLimitationPromise = sendPromise;

        try {
          const outcome = await raceWithTimeout(
            sendPromise,
            remainingLimitation,
          );
          if (
            outcome.timedOut ||
            !isMonitoringRuntimeResponse(outcome.value) ||
            !outcome.value.ok ||
            outcome.value.kind !== "LIMITATION_RECORDED"
          ) {
            this.limitationUndelivered = true;
          }
        } catch {
          this.limitationUndelivered = true;
        }
        this.inFlightLimitation = null;
        this.inFlightLimitationPromise = null;
      } else {
        this.limitationUndelivered = true;
        this.inFlightLimitation = null;
        this.inFlightLimitationPromise = null;
      }
    }

    // Step C.2: Send a separate subsequent report only if no earlier limitation
    // failed and >= MIN_BATCH_ATTEMPT_BUDGET_MS remains for the new delta.
    const remainingForNextLimitation = deadline - this.now();
    if (!this.limitationUndelivered && this.unsentDroppedDelta > 0) {
      if (remainingForNextLimitation >= MIN_BATCH_ATTEMPT_BUDGET_MS) {
        const nextReport: LimitationBatch = Object.freeze({
          type: "RECORD_MONITORING_LIMITATION",
          limitationId: this.createId(),
          limitation: "event_queue_overflow",
          droppedCount: this.unsentDroppedDelta,
          timestamp: this.now(),
        });
        this.unsentDroppedDelta = 0;
        this.inFlightLimitation = nextReport;

        const sendPromise = this.send(nextReport);
        this.inFlightLimitationPromise = sendPromise;

        try {
          const outcome = await raceWithTimeout(
            sendPromise,
            remainingForNextLimitation,
          );
          if (
            outcome.timedOut ||
            !isMonitoringRuntimeResponse(outcome.value) ||
            !outcome.value.ok ||
            outcome.value.kind !== "LIMITATION_RECORDED"
          ) {
            this.limitationUndelivered = true;
          }
        } catch {
          this.limitationUndelivered = true;
        }
        this.inFlightLimitation = null;
        this.inFlightLimitationPromise = null;
      } else {
        this.limitationUndelivered = true;
        this.unsentDroppedDelta = 0;
      }
    } else if (this.unsentDroppedDelta > 0) {
      this.limitationUndelivered = true;
      this.unsentDroppedDelta = 0;
    }

    this.stopped = true;
    return {
      acknowledgedCount: this.acknowledgedCount,
      undeliveredCount: this.undeliveredCount,
      limitationUndelivered: this.limitationUndelivered,
    };
  }

  public stop(): void {
    this.abortForUnauthorizedOrInvalidated();
  }
}
