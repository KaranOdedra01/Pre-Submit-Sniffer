// @vitest-environment jsdom
import { credentialField, matchingType } from "../extension/src/shared/field-context";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PermissionsManager,
  type ChromePermissionsAdapter,
} from "../extension/src/background/permissions.js";
import { handleMonitoringMessage } from "../extension/src/background/service-worker.js";
import {
  initFieldMonitor,
  registerBfcacheRecovery,
} from "../extension/src/content/field-monitor.js";
import { createDomObserver } from "../extension/src/content/dom-observer.js";
import { ContentMessageBridge } from "../extension/src/content/message-bridge.js";
import { ChromeStorageMonitoringStore } from "../extension/src/storage/monitoring-store.js";
import { ChromeSessionMonitoringStore } from "../extension/src/storage/session-store.js";
import {
  CONTENT_QUEUE_MAX_SIZE,
  MIN_BATCH_ATTEMPT_BUDGET_MS,
  MONITORING_BATCH_MAX_SIZE,
  PAGEHIDE_FLUSH_BUDGET_MS,
  type ContentFieldInteraction,
} from "../extension/src/shared/types.js";

function loadFixtureHtml(relPath: string): string {
  const fullPath = path.resolve(process.cwd(), relPath);
  const raw = fs.readFileSync(fullPath, "utf8");
  const match = raw.match(/<body>([\s\S]*?)<\/body>/i);
  return match?.[1] ?? raw;
}

describe("WS3 Content Field Monitor, DOM Observer, and Message Bridge", () => {
  const activeHandles: Array<{ teardown: () => void }> = [];

  afterEach(() => {
    for (const h of activeHandles.splice(0)) {
      h.teardown();
    }
    delete (globalThis as { chrome?: unknown }).chrome;
    document.body.innerHTML = "";
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("releases nested shadow observers through repeated detach, move and reattach cycles", async () => {
    const attached = vi.fn();
    const released = vi.fn();
    const observer = createDomObserver(attached, released);
    observer.observeDocument(document);
    const host = document.createElement("div");
    const outer = host.attachShadow({ mode: "open" });
    const innerHost = document.createElement("div");
    outer.append(innerHost);
    const inner = innerHost.attachShadow({ mode: "open" });
    const container = document.createElement("div");
    document.body.append(container);
    for (let i = 0; i < 100; i++) {
      document.body.append(host);
      await Promise.resolve();
      container.append(host);
      await Promise.resolve();
      expect(attached).toHaveBeenCalledTimes(1 + 2 * (i + 1));
      expect(released).toHaveBeenCalledTimes(2 * i);
      host.remove();
      await Promise.resolve();
      expect(released).toHaveBeenCalledTimes(2 * (i + 1));
    }
    expect(released).toHaveBeenCalledWith(inner);
    observer.disconnectAll();
    document.body.append(host);
    await Promise.resolve();
    expect(attached).toHaveBeenCalledTimes(201);
    expect(released).toHaveBeenCalledTimes(201);
  });

  it("monitors safe-form interactions and form-level submit without ever triggering value/text/cookie/storage getters", async () => {
    document.body.innerHTML = loadFixtureHtml("test-sites/safe-form/index.html");

    const valueGetterTrap = vi.fn(() => {
      throw new Error("PRIVACY VIOLATION: .value was read!");
    });
    const textGetterTrap = vi.fn(() => {
      throw new Error("PRIVACY VIOLATION: text/html was read!");
    });

    const emailEl = document.getElementById("email-input") as HTMLInputElement;
    const passwordEl = document.getElementById(
      "password-input",
    ) as HTMLInputElement;
    const textareaEl = document.getElementById(
      "notes-input",
    ) as HTMLTextAreaElement;
    const selectEl = document.getElementById(
      "region-select",
    ) as HTMLSelectElement;
    const richNoteEl = document.getElementById("rich-note") as HTMLElement;
    const formEl = document.getElementById(
      "safe-contact-form",
    ) as HTMLFormElement;

    for (const ctrl of [emailEl, passwordEl, textareaEl, selectEl]) {
      Object.defineProperty(ctrl, "value", {
        get: valueGetterTrap,
        configurable: true,
      });
    }
    Object.defineProperty(richNoteEl, "textContent", {
      get: textGetterTrap,
      configurable: true,
    });
    Object.defineProperty(richNoteEl, "innerText", {
      get: textGetterTrap,
      configurable: true,
    });
    Object.defineProperty(richNoteEl, "innerHTML", {
      get: textGetterTrap,
      configurable: true,
    });
    const cookieSpy = vi.spyOn(document, "cookie", "get");
    const localStorageSpy = vi.spyOn(window, "localStorage", "get");

    const sentMessages: unknown[] = [];
    const transport = {
      sendMessage: vi.fn((msg: unknown) => {
        sentMessages.push(msg);
        const interactions = (msg as { interactions?: unknown[] }).interactions;
        return Promise.resolve({
          ok: true,
          kind: "EVENTS_RECORDED",
          recordedCount: Array.isArray(interactions) ? interactions.length : 0,
          deduplicatedCount: 0,
        });
      }),
    };

    vi.useFakeTimers();
    const handle = initFieldMonitor({
      documentRef: document,
      windowRef: window,
      transport,
      now: () => 1_700_000_000_000,
    });
    activeHandles.push(handle);

    // Duplicate initialization returns active handle without attaching second set of listeners
    const duplicateHandle = initFieldMonitor({
      documentRef: document,
      windowRef: window,
      transport,
    });
    expect(duplicateHandle).toBe(handle);

    emailEl.dispatchEvent(
      new FocusEvent("focusin", { bubbles: true, composed: true }),
    );
    emailEl.dispatchEvent(
      new Event("input", { bubbles: true, composed: true }),
    );
    passwordEl.dispatchEvent(
      new FocusEvent("focusin", { bubbles: true, composed: true }),
    );
    passwordEl.dispatchEvent(
      new Event("input", { bubbles: true, composed: true }),
    );
    textareaEl.dispatchEvent(
      new Event("change", { bubbles: true, composed: true }),
    );
    selectEl.dispatchEvent(
      new Event("change", { bubbles: true, composed: true }),
    );
    richNoteEl.dispatchEvent(
      new Event("input", { bubbles: true, composed: true }),
    );

    const submitEvent = new Event("submit", {
      bubbles: true,
      cancelable: true,
      composed: true,
    });
    formEl.dispatchEvent(submitEvent);
    // Same Event instance re-dispatched cannot produce duplicate submit event
    document.dispatchEvent(submitEvent);

    await vi.advanceTimersByTimeAsync(200);

    expect(valueGetterTrap).not.toHaveBeenCalled();
    expect(textGetterTrap).not.toHaveBeenCalled();
    expect(cookieSpy).not.toHaveBeenCalled();
    expect(localStorageSpy).not.toHaveBeenCalled();

    const batches = sentMessages.filter(
      (m) =>
        typeof m === "object" &&
        m !== null &&
        (m as { type?: string }).type === "RECORD_FIELD_INTERACTIONS",
    ) as Array<{ interactions: ContentFieldInteraction[] }>;
    const recorded = batches.flatMap((b) => b.interactions);

    // Password events are excluded; retain ordinary interactions and one submit.
    expect(recorded).toHaveLength(6);
    expect(recorded.filter((e) => e.eventType === "submit")).toEqual([
      expect.objectContaining({
        controlKind: "form",
        fieldType: "form",
        sensitivityHint: "unknown",
        eventType: "submit",
      }),
    ]);

    const passwordEvents = recorded.filter((e) => e.fieldType === "password");
    expect(passwordEvents).toHaveLength(0);

    const serialized = JSON.stringify(sentMessages);
    expect(serialized).not.toContain("email-input");
    expect(serialized).not.toContain("password-input");
    expect(serialized).not.toContain("notes-input");
  });

  it("enforces strict autocomplete allowlist in memory and preserves synthetic fieldId across remove/reinsert", async () => {
    document.body.innerHTML = loadFixtureHtml(
      "test-sites/dynamic-form/index.html",
    );

    const container = document.getElementById("dynamic-container");
    const allowlistedInput = document.createElement("input");
    allowlistedInput.type = "text";
    allowlistedInput.setAttribute(
      "autocomplete",
      "section-pay shipping cc-number",
    );

    const unknownCustomInput = document.createElement("input");
    unknownCustomInput.type = "text";
    unknownCustomInput.setAttribute("autocomplete", "secret-custom-token");

    container?.appendChild(allowlistedInput);
    container?.appendChild(unknownCustomInput);

    const sentMessages: unknown[] = [];
    const transport = {
      sendMessage: vi.fn((msg: unknown) => {
        sentMessages.push(msg);
        return Promise.resolve({
          ok: true,
          kind: "EVENTS_RECORDED",
          recordedCount: 1,
          deduplicatedCount: 0,
        });
      }),
    };

    vi.useFakeTimers();
    const handle = initFieldMonitor({
      documentRef: document,
      windowRef: window,
      transport,
      now: () => 1_700_000_000_000,
    });
    activeHandles.push(handle);

    allowlistedInput.dispatchEvent(new Event("input", { bubbles: true }));
    unknownCustomInput.dispatchEvent(new Event("input", { bubbles: true }));

    // Remove and reinsert element in DOM, then interact again -> retains same synthetic fieldId
    container?.removeChild(allowlistedInput);
    container?.appendChild(allowlistedInput);
    allowlistedInput.dispatchEvent(new Event("change", { bubbles: true }));

    await vi.advanceTimersByTimeAsync(200);

    const batches = sentMessages.filter(
      (m) =>
        (m as { type?: string }).type === "RECORD_FIELD_INTERACTIONS",
    ) as Array<{ interactions: ContentFieldInteraction[] }>;
    const recorded = batches.flatMap((b) => b.interactions);

    expect(recorded).toHaveLength(3);
    expect(recorded[0]?.sensitivityHint).toBe("card_like");
    expect(recorded[1]?.sensitivityHint).toBe("unknown");
    expect(recorded[2]?.fieldId).toBe(recorded[0]?.fieldId);
    expect(JSON.stringify(recorded)).not.toContain("secret-custom-token");
    expect(JSON.stringify(recorded)).not.toContain("cc-number");
  });

  it("handles open and nested open Shadow DOM with single-owner deduplication and ignores closed Shadow DOM", async () => {
    document.body.innerHTML = loadFixtureHtml("test-sites/shadow-dom/index.html");

    const openHost = document.getElementById("open-host") as HTMLElement;
    const openRoot = openHost.attachShadow({ mode: "open" });
    const outerInput = document.createElement("input");
    outerInput.type = "email";
    openRoot.appendChild(outerInput);

    const nestedHost = document.createElement("div");
    openRoot.appendChild(nestedHost);
    const nestedRoot = nestedHost.attachShadow({ mode: "open" });
    const nestedInput = document.createElement("input");
    nestedInput.type = "tel";
    nestedRoot.appendChild(nestedInput);

    const closedHost = document.getElementById("closed-host") as HTMLElement;
    const closedRoot = closedHost.attachShadow({ mode: "closed" });
    const closedInput = document.createElement("input");
    closedInput.type = "password";
    closedRoot.appendChild(closedInput);

    const sentMessages: unknown[] = [];
    const transport = {
      sendMessage: vi.fn((msg: unknown) => {
        sentMessages.push(msg);
        return Promise.resolve({
          ok: true,
          kind: "EVENTS_RECORDED",
          recordedCount: 2,
          deduplicatedCount: 0,
        });
      }),
    };

    vi.useFakeTimers();
    const handle = initFieldMonitor({
      documentRef: document,
      windowRef: window,
      transport,
      now: () => 1_700_000_000_000,
    });
    activeHandles.push(handle);

    // Events inside open Shadow DOM & nested open Shadow DOM compose across shadow boundaries,
    // so both shadow root capture and document capture see the event — WeakSet<Event> must record each once.
    outerInput.dispatchEvent(
      new Event("input", { bubbles: true, composed: true }),
    );
    nestedInput.dispatchEvent(
      new Event("input", { bubbles: true, composed: true }),
    );
    // Composed focus/blur on closed Shadow DOM: document sees only the host, NOT closedInput
    closedInput.dispatchEvent(
      new Event("input", { bubbles: true, composed: true }),
    );
    closedInput.dispatchEvent(
      new Event("change", { bubbles: true, composed: false }),
    );

    await vi.advanceTimersByTimeAsync(200);

    const batches = sentMessages.filter(
      (m) =>
        (m as { type?: string }).type === "RECORD_FIELD_INTERACTIONS",
    ) as Array<{ interactions: ContentFieldInteraction[] }>;
    const recorded = batches.flatMap((b) => b.interactions);

    expect(recorded).toHaveLength(2);
    expect(recorded.every((e) => e.inShadowDom)).toBe(true);
    expect(recorded.map((e) => e.fieldType)).toEqual(["email", "tel"]);
  });

  it("keeps inFlightBatch immutable across retries while overflowing unsentQueue and retrying limitationId idempotently", async () => {
    vi.useFakeTimers();
    let seq = 0;
    const makeEvt = (idNum: number): ContentFieldInteraction => ({
      eventId: `evt_q_${String(idNum).padStart(4, "0")}`,
      fieldId: "f_1",
      controlKind: "input",
      fieldType: "email",
      sensitivityHint: "email",
      eventType: "input",
      inShadowDom: false,
      timestamp: 1_700_000_000_000 + idNum,
      sequence: ++seq,
    });

    const deferredBatchFailure: { reject?: () => void } = {};
    const sentInteractionPayloads: Array<readonly ContentFieldInteraction[]> = [];
    const sentLimitations: Array<{
      limitationId: string;
      droppedCount: number;
    }> = [];
    let batchAttempt = 0;
    let limitationAttempt = 0;
    let limSeq = 0;

    const bridge = new ContentMessageBridge(
      {
        sendMessage: vi.fn((msg: unknown) => {
          const typed = msg as {
            type: string;
            interactions?: readonly ContentFieldInteraction[];
            limitationId?: string;
            droppedCount?: number;
          };
          if (typed.type === "RECORD_FIELD_INTERACTIONS") {
            batchAttempt += 1;
            sentInteractionPayloads.push(typed.interactions ?? []);
            if (batchAttempt === 1) {
              return new Promise((_resolve, reject) => {
                deferredBatchFailure.reject = () => {
                  reject(new Error("Transient SW suspension"));
                };
              });
            }
            return Promise.resolve({
              ok: true,
              kind: "EVENTS_RECORDED",
              recordedCount: typed.interactions?.length ?? 0,
              deduplicatedCount: 0,
            });
          }

          limitationAttempt += 1;
          sentLimitations.push({
            limitationId: typed.limitationId ?? "",
            droppedCount: typed.droppedCount ?? 0,
          });
          if (limitationAttempt === 1) {
            return Promise.reject(new Error("Transient limit failure"));
          }
          return Promise.resolve({
            ok: true,
            kind: "LIMITATION_RECORDED",
            applied: true,
            totalDroppedEventCount: typed.droppedCount ?? 0,
          });
        }),
        now: () => 1_700_000_000_000,
        createId: () => `lim_seq_${String(++limSeq).padStart(4, "0")}`,
      },
      () => undefined,
    );

    // Enqueue 50 events to form the first in-flight batch, then start flush
    for (let i = 1; i <= MONITORING_BATCH_MAX_SIZE; i += 1) {
      bridge.enqueueInteraction(makeEvt(i));
    }
    await vi.advanceTimersByTimeAsync(150);
    expect(sentInteractionPayloads).toHaveLength(1);
    const firstBatchIds = sentInteractionPayloads[0]?.map((e) => e.eventId);

    // While first batch (50 events) is in-flight, enqueue 153 more events ->
    // 150 remain in unsentQueue (total 200), 3 oldest UNSENT events (evt_q_0051..0053) are shed!
    for (let i = 51; i <= CONTENT_QUEUE_MAX_SIZE + 3; i += 1) {
      bridge.enqueueInteraction(makeEvt(i));
    }

    // Fail the first in-flight batch attempt -> retry after 200ms must preserve exact firstBatchIds
    deferredBatchFailure.reject?.();
    await vi.advanceTimersByTimeAsync(2_000);

    // Second attempt is the exact same immutable inFlightBatch!
    expect(sentInteractionPayloads[1]?.map((e) => e.eventId)).toEqual(
      firstBatchIds,
    );
    // All remaining unsent batches flush sequentially (events 54..203 = 150 events -> 3 batches)
    const deliveredIds = sentInteractionPayloads
      .slice(1)
      .flatMap((b) => b.map((e) => e.eventId));
    expect(deliveredIds).toHaveLength(200);
    expect(deliveredIds).toContain("evt_q_0001");
    expect(deliveredIds).toContain("evt_q_0050");
    expect(deliveredIds).not.toContain("evt_q_0051");
    expect(deliveredIds).not.toContain("evt_q_0053");
    expect(deliveredIds).toContain("evt_q_0054");

    // Failed first limitation report ("lim_seq_0001", droppedCount: 1) was retried with
    // identical ID & payload; subsequent drops flushed under a new ID ("lim_seq_0002", droppedCount: 2).
    expect(sentLimitations).toEqual([
      { limitationId: "lim_seq_0001", droppedCount: 1 },
      { limitationId: "lim_seq_0001", droppedCount: 1 },
      { limitationId: "lim_seq_0002", droppedCount: 2 },
    ]);
    expect(bridge.getDiagnostics()).toMatchObject({
      acknowledgedCount: 200,
      undeliveredCount: 0,
      limitationUndelivered: false,
      degraded: false,
    });
  });

  it("enforces bounded pagehide multi-batch flush within 250ms and skips batches or limitation attempts below 25ms", async () => {
    let fakeClock = 1_700_000_000_000;
    const postPageHideMessages: Array<{ type: string; count?: number }> = [];
    let duringPageHide = false;
    const pendingInFlight: { resolve?: () => void } = {};
    let batchCount = 0;

    const bridge = new ContentMessageBridge(
      {
        sendMessage: vi.fn((msg: unknown) => {
          const typed = msg as {
            type: string;
            interactions?: unknown[];
          };
          if (duringPageHide) {
            postPageHideMessages.push({
              type: typed.type,
              ...(typed.interactions !== undefined
                ? { count: typed.interactions.length }
                : {}),
            });
          }

          if (typed.type === "RECORD_FIELD_INTERACTIONS") {
            batchCount += 1;
            if (batchCount === 1) {
              // Hold first 50-event batch in-flight until pagehide begins
              return new Promise((resolve) => {
                pendingInFlight.resolve = () => {
                  fakeClock += 120;
                  resolve({
                    ok: true,
                    kind: "EVENTS_RECORDED",
                    recordedCount: typed.interactions?.length ?? 0,
                    deduplicatedCount: 0,
                  });
                };
              });
            }
            // Batch #2 during pagehide takes another 120ms -> total 240ms (remaining 10ms < 25ms!)
            fakeClock += 120;
            return Promise.resolve({
              ok: true,
              kind: "EVENTS_RECORDED",
              recordedCount: typed.interactions?.length ?? 0,
              deduplicatedCount: 0,
            });
          }

          // Reject initial limitation attempt synchronously so unsentDroppedDelta stays > 0 or inFlightLimitation waits
          return new Promise(() => undefined);
        }),
        now: () => fakeClock,
        createId: () => "lim_pagehide_0001",
      },
      () => undefined,
    );

    // Enqueue 50 -> starts inFlightBatch #1; then enqueue 152 more -> 150 in unsentQueue + 2 dropped -> limitation pending
    for (let i = 1; i <= CONTENT_QUEUE_MAX_SIZE + 2; i += 1) {
      bridge.enqueueInteraction({
        eventId: `evt_ph_${String(i).padStart(4, "0")}`,
        fieldId: "f_1",
        controlKind: "input",
        fieldType: "email",
        sensitivityHint: "email",
        eventType: "input",
        inShadowDom: false,
        timestamp: 1_700_000_000_000 + i,
        sequence: i,
      });
    }

    // Start pagehide while inFlightBatch #1 (50), 150 unsentQueue, and pending limitation are all open
    duringPageHide = true;
    const flushPromise = bridge.flushOnPageHide();
    pendingInFlight.resolve?.();
    const result = await flushPromise;

    expect(PAGEHIDE_FLUSH_BUDGET_MS).toBe(250);
    expect(MIN_BATCH_ATTEMPT_BUDGET_MS).toBe(25);

    // Only batch #2 started during pagehide (batch #1 was already in flight, consuming 120ms;
    // batch #2 consumed another 120ms leaving 10ms < 25ms). Neither batches 3-4 nor a new limitation
    // attempt may start when <25ms remains.
    expect(postPageHideMessages).toEqual([
      { type: "RECORD_FIELD_INTERACTIONS", count: 50 },
    ]);
    expect(result).toEqual({
      acknowledgedCount: 100,
      undeliveredCount: 100,
      limitationUndelivered: true,
    });
  });

  it("rejects untrusted STOP_FIELD_MONITORING senders and tears down cleanly when trusted", () => {
    document.body.innerHTML = loadFixtureHtml("test-sites/safe-form/index.html");

    const listeners: Array<
      (
        msg: unknown,
        sender: chrome.runtime.MessageSender,
        sendResponse: (res?: unknown) => void,
      ) => boolean
    > = [];
    const removeListener = vi.fn(
      (
        cb: (
          msg: unknown,
          sender: chrome.runtime.MessageSender,
          sendResponse: (res?: unknown) => void,
        ) => boolean,
      ) => {
        const idx = listeners.indexOf(cb);
        if (idx >= 0) {
          listeners.splice(idx, 1);
        }
      },
    );

    (globalThis as { chrome?: unknown }).chrome = {
      runtime: {
        id: "ext-id-1",
        sendMessage: vi.fn(() =>
          Promise.resolve({ ok: true, kind: "MONITOR_READY_RECORDED" }),
        ),
        onMessage: {
          addListener: (
            cb: (
              msg: unknown,
              sender: chrome.runtime.MessageSender,
              sendResponse: (res?: unknown) => void,
            ) => boolean,
          ) => {
            listeners.push(cb);
          },
          removeListener,
        },
      },
    };

    const handle = initFieldMonitor({
      documentRef: document,
      windowRef: window,
    });
    activeHandles.push(handle);
    expect(listeners).toHaveLength(1);

    const listener = listeners[0];
    // Untrusted sender with wrong runtime ID -> ignored
    listener?.(
      { type: "STOP_FIELD_MONITORING" },
      { id: "attacker-ext" },
      vi.fn(),
    );
    expect(handle.getDiagnostics().stopped).toBe(false);

    // Content script sender (sender.tab present) -> ignored
    listener?.(
      { type: "STOP_FIELD_MONITORING" },
      {
        id: "ext-id-1",
        tab: { id: 5 } as chrome.tabs.Tab,
      },
      vi.fn(),
    );
    expect(handle.getDiagnostics().stopped).toBe(false);

    // Trusted background/extension sender (id matches, tab undefined) -> stops monitor cleanly
    const sendResponse = vi.fn();
    listener?.(
      { type: "STOP_FIELD_MONITORING" },
      { id: "ext-id-1" },
      sendResponse,
    );
    expect(sendResponse).toHaveBeenCalledWith({ ok: true });
    expect(handle.getDiagnostics().stopped).toBe(true);
    expect(removeListener).toHaveBeenCalledTimes(1);

    // Can re-initialize cleanly after teardown
    const reinitHandle = initFieldMonitor({
      documentRef: document,
      windowRef: window,
    });
    activeHandles.push(reinitHandle);
    expect(reinitHandle).not.toBe(handle);
    expect(reinitHandle.getDiagnostics().stopped).toBe(false);
  });

  it("preserves unsentDroppedDelta on pagehide when an inFlightLimitation is already active and sends or flags it cleanly", async () => {
    vi.useFakeTimers();
    let fakeClock = 1_700_000_000_000;
    let limSeq = 0;

    // Scenario A: first in-flight limitation ACKs with >= 25ms left -> separate second report is sent
    const pendingBatch: { resolve?: () => void } = {};
    const pendingLim1: { resolve?: () => void } = {};
    const sentLimReports: Array<{
      limitationId: string;
      droppedCount: number;
    }> = [];

    const bridgeA = new ContentMessageBridge(
      {
        sendMessage: vi.fn((msg: unknown) => {
          const typed = msg as {
            type: string;
            interactions?: unknown[];
            limitationId?: string;
            droppedCount?: number;
          };
          if (typed.type === "RECORD_FIELD_INTERACTIONS") {
            if (!pendingBatch.resolve) {
              return new Promise((resolve) => {
                pendingBatch.resolve = () => {
                  resolve({
                    ok: true,
                    kind: "EVENTS_RECORDED",
                    recordedCount: typed.interactions?.length ?? 0,
                    deduplicatedCount: 0,
                  });
                };
              });
            }
            return Promise.resolve({
              ok: true,
              kind: "EVENTS_RECORDED",
              recordedCount: typed.interactions?.length ?? 0,
              deduplicatedCount: 0,
            });
          }

          sentLimReports.push({
            limitationId: typed.limitationId ?? "",
            droppedCount: typed.droppedCount ?? 0,
          });
          if (sentLimReports.length === 1) {
            return new Promise((resolve) => {
              pendingLim1.resolve = () => {
                fakeClock += 20;
                resolve({
                  ok: true,
                  kind: "LIMITATION_RECORDED",
                  applied: true,
                  totalDroppedEventCount: 1,
                });
              };
            });
          }
          fakeClock += 10;
          return Promise.resolve({
            ok: true,
            kind: "LIMITATION_RECORDED",
            applied: true,
            totalDroppedEventCount: 3,
          });
        }),
        now: () => fakeClock,
        createId: () => `lim_split_${String(++limSeq).padStart(4, "0")}`,
      },
      () => undefined,
    );

    // Hold batch #1 in flight, then overflow #201 (starts lim_1 with droppedCount: 1) and #202..203 (+2 delta)
    for (let i = 1; i <= CONTENT_QUEUE_MAX_SIZE + 3; i += 1) {
      bridgeA.enqueueInteraction({
        eventId: `evt_limsplit_${String(i).padStart(4, "0")}`,
        fieldId: "f_1",
        controlKind: "input",
        fieldType: "email",
        sensitivityHint: "email",
        eventType: "input",
        inShadowDom: false,
        timestamp: fakeClock + i,
        sequence: i,
      });
    }

    const flushPromiseA = bridgeA.flushOnPageHide();
    pendingBatch.resolve?.();
    await Promise.resolve();
    pendingLim1.resolve?.();
    const resA = await flushPromiseA;

    expect(sentLimReports).toEqual([
      { limitationId: "lim_split_0001", droppedCount: 1 },
      { limitationId: "lim_split_0002", droppedCount: 2 },
    ]);
    expect(resA.limitationUndelivered).toBe(false);

    // Scenario B: first limitation finishes with <25ms remaining -> second report NOT sent, limitationUndelivered: true
    fakeClock = 1_700_000_000_000;
    limSeq = 0;
    const pendingBatchB: { resolve?: () => void } = {};
    const pendingLimB: { resolve?: () => void } = {};
    const sentLimB: Array<{ limitationId: string; droppedCount: number }> = [];

    const bridgeB = new ContentMessageBridge(
      {
        sendMessage: vi.fn((msg: unknown) => {
          const typed = msg as {
            type: string;
            interactions?: unknown[];
            limitationId?: string;
            droppedCount?: number;
          };
          if (typed.type === "RECORD_FIELD_INTERACTIONS") {
            if (!pendingBatchB.resolve) {
              return new Promise((resolve) => {
                pendingBatchB.resolve = () => {
                  resolve({
                    ok: true,
                    kind: "EVENTS_RECORDED",
                    recordedCount: typed.interactions?.length ?? 0,
                    deduplicatedCount: 0,
                  });
                };
              });
            }
            return Promise.resolve({
              ok: true,
              kind: "EVENTS_RECORDED",
              recordedCount: typed.interactions?.length ?? 0,
              deduplicatedCount: 0,
            });
          }

          sentLimB.push({
            limitationId: typed.limitationId ?? "",
            droppedCount: typed.droppedCount ?? 0,
          });
          return new Promise((resolve) => {
            pendingLimB.resolve = () => {
              // Leaves only 10ms (< 25ms) after first limitation ACK
              fakeClock += 240;
              resolve({
                ok: true,
                kind: "LIMITATION_RECORDED",
                applied: true,
                totalDroppedEventCount: 1,
              });
            };
          });
        }),
        now: () => fakeClock,
        createId: () => `lim_tight_${String(++limSeq).padStart(4, "0")}`,
      },
      () => undefined,
    );

    for (let i = 1; i <= CONTENT_QUEUE_MAX_SIZE + 3; i += 1) {
      bridgeB.enqueueInteraction({
        eventId: `evt_tight_${String(i).padStart(4, "0")}`,
        fieldId: "f_1",
        controlKind: "input",
        fieldType: "email",
        sensitivityHint: "email",
        eventType: "input",
        inShadowDom: false,
        timestamp: fakeClock + i,
        sequence: i,
      });
    }

    const flushPromiseB = bridgeB.flushOnPageHide();
    pendingBatchB.resolve?.();
    await Promise.resolve();
    pendingLimB.resolve?.();
    const resB = await flushPromiseB;

    expect(sentLimB).toEqual([
      { limitationId: "lim_tight_0001", droppedCount: 1 },
    ]);
    expect(resB.limitationUndelivered).toBe(true);
  });

  it("handles null documentElement safely and discovers post-load open ShadowRoots on composed events without prototype patching", async () => {
    // Document with documentElement === null initializes and tears down safely
    const emptyDoc = document.implementation.createDocument(null, null, null);
    expect(emptyDoc.documentElement).toBeNull();
    const emptyHandle = initFieldMonitor({
      documentRef: emptyDoc,
      windowRef: window,
      transport: {
        sendMessage: vi.fn(() =>
          Promise.resolve({
            ok: true,
            kind: "EVENTS_RECORDED",
            recordedCount: 0,
            deduplicatedCount: 0,
          }),
        ),
      },
    });
    activeHandles.push(emptyHandle);
    emptyHandle.teardown();

    // Post-load attachShadow({ mode: "open" }) without prototype patching
    document.body.innerHTML = `<div id="late-host"></div>`;
    const sentMessages: unknown[] = [];
    const transport = {
      sendMessage: vi.fn((msg: unknown) => {
        sentMessages.push(msg);
        return Promise.resolve({
          ok: true,
          kind: "EVENTS_RECORDED",
          recordedCount: 1,
          deduplicatedCount: 0,
        });
      }),
    };

    vi.useFakeTimers();
    const handle = initFieldMonitor({
      documentRef: document,
      windowRef: window,
      transport,
      now: () => 1_700_000_000_000,
    });
    activeHandles.push(handle);

    const lateHost = document.getElementById("late-host") as HTMLElement;
    const lateRoot = lateHost.attachShadow({ mode: "open" });
    const lateInput = document.createElement("input");
    lateInput.type = "email";
    lateRoot.appendChild(lateInput);

    // Non-composed change dispatched BEFORE any composed event stays inside the newly
    // attached shadow root because attachShadow is not monkey-patched.
    lateInput.dispatchEvent(new Event("change", { bubbles: true, composed: false }));
    await vi.advanceTimersByTimeAsync(200);
    expect(sentMessages).toHaveLength(0);

    // Composed focusin discovers lateRoot via composedPath(), enabling subsequent non-composed change capture.
    lateInput.dispatchEvent(
      new FocusEvent("focusin", { bubbles: true, composed: true }),
    );
    lateInput.dispatchEvent(new Event("change", { bubbles: true, composed: false }));
    await vi.advanceTimersByTimeAsync(200);

    const batches = sentMessages.filter(
      (m) => (m as { type?: string }).type === "RECORD_FIELD_INTERACTIONS",
    ) as Array<{ interactions: ContentFieldInteraction[] }>;
    const recorded = batches.flatMap((b) => b.interactions);

    expect(recorded.map((e) => e.eventType)).toEqual(["focus", "change"]);
    expect(recorded.every((e) => e.inShadowDom)).toBe(true);
  });

  it("enters degraded state and tears down after 3 failed batch or limitation delivery attempts", async () => {
    vi.useFakeTimers();

    // A1: 3 consecutive batch delivery failures -> degraded: true, undeliveredCount, teardown()
    const batchSend = vi.fn<(msg: unknown) => Promise<unknown>>(() =>
      Promise.reject(new Error("Transient IPC")),
    );
    const stopBatchSpy = vi.fn();
    const batchBridge = new ContentMessageBridge(
      {
        sendMessage: batchSend,
        now: () => 1_700_000_000_000,
      },
      stopBatchSpy,
    );

    batchBridge.enqueueInteraction({
      eventId: "evt_exhaust_0001",
      fieldId: "f_1",
      controlKind: "input",
      fieldType: "email",
      sensitivityHint: "email",
      eventType: "blur",
      inShadowDom: false,
      timestamp: 1_700_000_000_001,
      sequence: 1,
    });
    batchBridge.enqueueInteraction({
      eventId: "evt_exhaust_0002",
      fieldId: "f_1",
      controlKind: "input",
      fieldType: "email",
      sensitivityHint: "email",
      eventType: "input",
      inShadowDom: false,
      timestamp: 1_700_000_000_002,
      sequence: 2,
    });

    await vi.advanceTimersByTimeAsync(2_000);
    const batchCalls = batchSend.mock.calls.filter(
      (call) =>
        (call[0] as { type?: string } | undefined)?.type ===
        "RECORD_FIELD_INTERACTIONS",
    );
    const stoppedCalls = batchSend.mock.calls.filter(
      (call) =>
        (call[0] as { type?: string } | undefined)?.type ===
        "FIELD_MONITOR_STOPPED",
    );
    expect(batchCalls).toHaveLength(3);
    expect(stoppedCalls).toHaveLength(1);
    expect(stopBatchSpy).toHaveBeenCalledTimes(1);
    expect(batchBridge.getDiagnostics()).toMatchObject({
      degraded: true,
      undeliveredCount: 2,
      acknowledgedCount: 0,
    });

    // A2: 3 consecutive limitation delivery failures -> degraded: true, limitationUndelivered: true, teardown()
    const limSend = vi.fn((msg: unknown) => {
      const typed = msg as { type: string };
      if (typed.type === "RECORD_FIELD_INTERACTIONS") {
        // Hold batch #1 open while overflowing queue to trigger limitation reports
        return new Promise(() => undefined);
      }
      return Promise.reject(new Error("Limitation endpoint unreachable"));
    });
    const stopLimSpy = vi.fn();
    const limBridge = new ContentMessageBridge(
      {
        sendMessage: limSend,
        now: () => 1_700_000_000_000,
        createId: () => "lim_exhaust_0001",
      },
      stopLimSpy,
    );

    for (let i = 1; i <= CONTENT_QUEUE_MAX_SIZE + 1; i += 1) {
      limBridge.enqueueInteraction({
        eventId: `evt_limexh_${String(i).padStart(4, "0")}`,
        fieldId: "f_1",
        controlKind: "input",
        fieldType: "email",
        sensitivityHint: "email",
        eventType: "input",
        inShadowDom: false,
        timestamp: 1_700_000_000_000 + i,
        sequence: i,
      });
    }

    await vi.advanceTimersByTimeAsync(2_000);
    const limCalls = limSend.mock.calls.filter(
      (call) =>
        (call[0] as { type?: string }).type === "RECORD_MONITORING_LIMITATION",
    );
    expect(limCalls).toHaveLength(3);
    expect(stopLimSpy).toHaveBeenCalledTimes(1);
    expect(limBridge.getDiagnostics()).toMatchObject({
      degraded: true,
      limitationUndelivered: true,
    });
  });

  it.each(["timer", "pagehide"])(
    "handles synchronous invalidation during %s delivery",
    async (delivery) => {
      vi.useFakeTimers();
      const sendMessage = vi.fn(() => {
        throw new Error("Extension context invalidated.");
      });
      const handle = initFieldMonitor({ transport: { sendMessage } });
      activeHandles.push(handle);
      const input = document.createElement("input");
      document.body.append(input);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      if (delivery === "pagehide") {
        const result = await handle.flushOnPageHide();
        expect(result.undeliveredCount).toBe(1);
      }
      await vi.advanceTimersByTimeAsync(2000);
      expect(handle.getDiagnostics().stopped).toBe(true);
      input.dispatchEvent(new Event("change", { bubbles: true }));
      await vi.advanceTimersByTimeAsync(2000);
      expect(sendMessage).toHaveBeenCalledTimes(1);
    },
  );

  it("aborts immediately without retries on Extension context invalidated or INVALID_REQUEST", async () => {
    vi.useFakeTimers();

    // B1: "Extension context invalidated." aborts on attempt 1 with zero retries
    document.body.innerHTML = loadFixtureHtml("test-sites/safe-form/index.html");
    const invalidatedSend = vi.fn(() =>
      Promise.reject(new Error("Extension context invalidated.")),
    );
    const handle1 = initFieldMonitor({
      documentRef: document,
      windowRef: window,
      transport: { sendMessage: invalidatedSend, now: () => 1_700_000_000_000 },
    });
    activeHandles.push(handle1);

    const email1 = document.getElementById("email-input") as HTMLInputElement;
    email1.dispatchEvent(new Event("change", { bubbles: true }));
    await vi.advanceTimersByTimeAsync(2_000);

    expect(invalidatedSend).toHaveBeenCalledTimes(1);
    expect(handle1.getDiagnostics().stopped).toBe(true);

    // B2: { ok: false, errorCode: "INVALID_REQUEST" } aborts on attempt 1 with zero retries
    const unauthorizedSend = vi.fn<(msg: unknown) => Promise<unknown>>(() =>
      Promise.resolve({
        ok: false,
        errorCode: "INVALID_REQUEST",
        message: "Monitoring is not authorized for this tab or origin.",
      }),
    );
    const handle2 = initFieldMonitor({
      documentRef: document,
      windowRef: window,
      transport: { sendMessage: unauthorizedSend, now: () => 1_700_000_000_000 },
    });
    activeHandles.push(handle2);

    email1.dispatchEvent(new Event("change", { bubbles: true }));
    await vi.advanceTimersByTimeAsync(2_000);

    const batchAttemptCalls = unauthorizedSend.mock.calls.filter(
      (call) =>
        (call[0] as { type?: string } | undefined)?.type ===
        "RECORD_FIELD_INTERACTIONS",
    );
    const stopNotifyCalls = unauthorizedSend.mock.calls.filter(
      (call) =>
        (call[0] as { type?: string } | undefined)?.type ===
        "FIELD_MONITOR_STOPPED",
    );
    expect(batchAttemptCalls).toHaveLength(1);
    expect(stopNotifyCalls).toHaveLength(1);
    expect(handle2.getDiagnostics().stopped).toBe(true);
  });

  it.each(["transport", "internal", "denied", "malformed", "hidden", "exhausted"])(
    "bounds child readiness retries and respects teardown (%s)", async scenario => {
      vi.useFakeTimers();
      const frame = document.createElement("iframe");
      document.body.append(frame);
      const win = frame.contentWindow;
      if (!win) throw new Error("Missing test frame");
      const send = vi.fn((message: { type: string }) => {
        if (message.type !== "FIELD_MONITOR_READY") return Promise.resolve(false);
        if (scenario === "malformed") return Promise.resolve({});
        if (scenario === "denied") return Promise.resolve({
          ok: false, errorCode: "INVALID_REQUEST", message: "Denied",
        });
        if (scenario === "exhausted" || send.mock.calls.length === 1) {
          if (scenario === "internal") return Promise.resolve({
            ok: false, errorCode: "INTERNAL_ERROR", message: "Unavailable",
          });
          return Promise.reject(new Error("Worker restarting"));
        }
        return Promise.resolve({ ok: true, kind: "MONITOR_READY_RECORDED" });
      });
      (globalThis as {chrome?: unknown}).chrome = {runtime: {
        id: "extension", sendMessage: send, onMessage: {addListener: vi.fn(), removeListener: vi.fn()},
      }};
      const monitor = initFieldMonitor({ windowRef: win, documentRef: win.document });
      activeHandles.push(monitor);
      await vi.advanceTimersByTimeAsync(50);
      if (scenario === "hidden") win.dispatchEvent(new Event("pagehide"));
      await vi.advanceTimersByTimeAsync(3000);
      const types = send.mock.calls.map(([message]) => message.type);
      const recovered = scenario === "transport" || scenario === "internal";
      expect(types.filter(type => type === "FIELD_MONITOR_READY")).toHaveLength(
        recovered ? 2 : scenario === "exhausted" ? 3 : 1);
      expect(types.filter(type => type === "PSS_START")).toHaveLength(recovered ? 1 : 0);
    },
  );

  it("tears down when FIELD_MONITOR_READY fails or throws synchronously", async () => {
    const markerSymbol = Symbol.for("pss.fieldMonitorActive.v1");
    document.body.innerHTML = loadFixtureHtml("test-sites/safe-form/index.html");
    const emailEl = document.getElementById("email-input") as HTMLInputElement;

    // Case 1: Resolved failure response { ok: false, errorCode: "INVALID_REQUEST" }
    const readyRejectMessages: unknown[] = [];
    (globalThis as { chrome?: unknown }).chrome = {
      runtime: {
        id: "ext-id-ready-fail",
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
        sendMessage: vi.fn((msg: unknown) => {
          readyRejectMessages.push(msg);
          return Promise.resolve({
            ok: false,
            errorCode: "INVALID_REQUEST",
            message: "Monitoring is not authorized for this tab or origin.",
          });
        }),
      },
    };

    const handle1 = initFieldMonitor({
      documentRef: document,
      windowRef: window,
      now: () => 1_700_000_000_000,
    });
    activeHandles.push(handle1);

    await vi.waitFor(() => {
      expect(
        (globalThis as Record<symbol, unknown>)[markerSymbol],
      ).toBeUndefined();
    });

    emailEl.dispatchEvent(new Event("input", { bubbles: true }));
    expect(readyRejectMessages).toEqual([{ type: "FIELD_MONITOR_READY" }]);

    // Case 2: Synchronous exception thrown by chrome.runtime.sendMessage
    const syncThrowMessages: unknown[] = [];
    (globalThis as { chrome?: unknown }).chrome = {
      runtime: {
        id: "ext-id-sync-throw",
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
        sendMessage: vi.fn((msg: unknown) => {
          syncThrowMessages.push(msg);
          throw new Error("Extension context invalidated.");
        }),
      },
    };

    const handle2 = initFieldMonitor({
      documentRef: document,
      windowRef: window,
      now: () => 1_700_000_000_000,
    });
    activeHandles.push(handle2);

    expect((globalThis as Record<symbol, unknown>)[markerSymbol]).toBeUndefined();
    emailEl.dispatchEvent(new Event("input", { bubbles: true }));
    expect(syncThrowMessages).toEqual([{ type: "FIELD_MONITOR_READY" }]);
  });

  it("notifies FIELD_MONITOR_STOPPED when ContentMessageBridge degrades or hits INVALID_REQUEST", async () => {
    vi.useFakeTimers();

    const sentTypes: string[] = [];
    const sendFn = vi.fn((msg: unknown) => {
      const type = (msg as { type: string }).type;
      sentTypes.push(type);
      if (type === "FIELD_MONITOR_STOPPED") {
        return Promise.resolve({ ok: true, kind: "MONITOR_STOPPED_RECORDED" });
      }
      return Promise.reject(new Error("Transient failure"));
    });
    const stopSpy = vi.fn();
    const bridge = new ContentMessageBridge(
      { sendMessage: sendFn, now: () => 1_700_000_000_000 },
      stopSpy,
    );

    bridge.enqueueInteraction({
      eventId: "evt_stop_deg_01",
      fieldId: "f_1",
      controlKind: "input",
      fieldType: "email",
      sensitivityHint: "email",
      eventType: "blur",
      inShadowDom: false,
      timestamp: 1_700_000_000_000,
      sequence: 1,
    });

    await vi.advanceTimersByTimeAsync(2_500);

    expect(stopSpy).toHaveBeenCalledTimes(1);
    expect(bridge.getDiagnostics().degraded).toBe(true);
    expect(sentTypes).toEqual([
      "RECORD_FIELD_INTERACTIONS",
      "RECORD_FIELD_INTERACTIONS",
      "RECORD_FIELD_INTERACTIONS",
      "FIELD_MONITOR_STOPPED",
    ]);
  });

  it("captures post-init dynamic f_1 and f_2 insertions and persists both end-to-end", async () => {
    vi.useFakeTimers();
    const nowMs = 1_700_000_000_000;
    document.body.innerHTML = loadFixtureHtml("test-sites/dynamic-form/index.html");

    const localData = new Map<string, unknown>();
    const sessionData = new Map<string, unknown>();
    const monitoringStore = new ChromeStorageMonitoringStore({
      get: (key: string) => Promise.resolve({ [key]: localData.get(key) }),
      set: (items: Record<string, unknown>) => {
        for (const [k, v] of Object.entries(items)) {
          localData.set(k, v);
        }
        return Promise.resolve();
      },
    });
    const sessionStore = new ChromeSessionMonitoringStore({
      get: (key: string) => Promise.resolve({ [key]: sessionData.get(key) }),
      set: (items: Record<string, unknown>) => {
        for (const [k, v] of Object.entries(items)) {
          sessionData.set(k, v);
        }
        return Promise.resolve();
      },
    });
    const permissionsAdapter: ChromePermissionsAdapter = {
      getAll: () => Promise.resolve({ origins: [] }),
      contains: () => Promise.resolve(false),
      remove: () => Promise.resolve(false),
    };
    const permissionsManager = new PermissionsManager(
      permissionsAdapter,
      monitoringStore,
    );
    const fakeTab = {
      id: 42,
      active: true,
      incognito: false,
      url: "http://localhost:3000/dynamic-form/",
    } as chrome.tabs.Tab;
    const deps = {
      runtimeId: "ext-e2e-dynamic",
      monitoringStore,
      sessionStore,
      permissionsManager,
      tabs: {
        get: () => Promise.resolve(fakeTab),
        query: () => Promise.resolve([fakeTab]),
      },
      hasMonitoringCapability: true,
      now: () => nowMs,
    };

    await sessionStore.addActiveTab(42, "http://localhost:3000");

    const contentSender: chrome.runtime.MessageSender = {
      id: "ext-e2e-dynamic",
      tab: fakeTab,
      origin: "http://localhost:3000",
      frameId: 0,
    };
    const transportSend = vi.fn((msg: unknown) =>
      handleMonitoringMessage(msg, contentSender, deps),
    );
    (globalThis as { chrome?: unknown }).chrome = {
      runtime: {
        id: "ext-e2e-dynamic",
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
        sendMessage: transportSend,
      },
    };

    // Initialize monitor BEFORE any dynamic fields exist inside #dynamic-container.
    const handle = initFieldMonitor({
      transport: { sendMessage: transportSend },
      documentRef: document,
      windowRef: window,
      now: () => nowMs,
    });
    activeHandles.push(handle);

    await vi.waitFor(async () => {
      expect(await sessionStore.hasReadyTab(42, "http://localhost:3000")).toBe(
        true,
      );
    });

    const container = document.getElementById("dynamic-container") as HTMLElement;

    const addDynamicEmail = (index: number): HTMLInputElement => {
      const wrapper = document.createElement("div");
      const input = document.createElement("input");
      input.type = "email";
      input.autocomplete = "email";
      input.setAttribute("data-dynamic-index", String(index));
      input.value = `DYNAMIC_SECRET_${String(index)}`;
      wrapper.appendChild(input);
      container.appendChild(wrapper);
      return input;
    };

    const firstDynamic = addDynamicEmail(1);
    firstDynamic.dispatchEvent(
      new FocusEvent("focusin", { bubbles: true, composed: true }),
    );
    firstDynamic.dispatchEvent(
      new Event("input", { bubbles: true, composed: true }),
    );
    firstDynamic.dispatchEvent(
      new Event("change", { bubbles: true, composed: true }),
    );
    firstDynamic.dispatchEvent(
      new FocusEvent("focusout", { bubbles: true, composed: true }),
    );
    await vi.advanceTimersByTimeAsync(200);

    const secondDynamic = addDynamicEmail(2);
    secondDynamic.dispatchEvent(
      new FocusEvent("focusin", { bubbles: true, composed: true }),
    );
    secondDynamic.dispatchEvent(
      new Event("input", { bubbles: true, composed: true }),
    );
    secondDynamic.dispatchEvent(
      new Event("change", { bubbles: true, composed: true }),
    );
    secondDynamic.dispatchEvent(
      new FocusEvent("focusout", { bubbles: true, composed: true }),
    );
    await vi.advanceTimersByTimeAsync(200);

    const persisted = await monitoringStore.getState(nowMs);
    expect(persisted.events).toHaveLength(8);
    expect(persisted.events.slice(0, 4).every((e) => e.fieldId === "f_1")).toBe(
      true,
    );
    expect(persisted.events.slice(4, 8).every((e) => e.fieldId === "f_2")).toBe(
      true,
    );
    expect(persisted.events.map((e) => e.eventType)).toEqual([
      "focus",
      "input",
      "change",
      "blur",
      "focus",
      "input",
      "change",
      "blur",
    ]);
    expect(persisted.events.map((e) => e.sequence)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8,
    ]);
    expect(
      persisted.events.every(
        (e) => e.tabId === 42 && e.pageOrigin === "http://localhost:3000",
      ),
    ).toBe(true);
    const serialized = JSON.stringify(persisted);
    expect(serialized).not.toContain("DYNAMIC_SECRET_1");
    expect(serialized).not.toContain("DYNAMIC_SECRET_2");
    expect(serialized).not.toContain("dynamic-form");
  });

  it("reinitializes monitoring on persisted pageshow (bfcache restore) only when extension runtime exists", () => {
    const start = vi.fn();
    const cleanup = registerBfcacheRecovery(window, start);
    activeHandles.push({ teardown: cleanup });

    // Non-persisted or missing runtime: does not restart.
    window.dispatchEvent(new Event("pageshow"));
    expect(start).not.toHaveBeenCalled();

    const persistedEvent = new Event("pageshow");
    Object.defineProperty(persistedEvent, "persisted", { value: true });
    window.dispatchEvent(persistedEvent);
    expect(start).not.toHaveBeenCalled();

    // Persisted pageshow with active extension runtime restarts monitoring.
    (globalThis as { chrome?: unknown }).chrome = {
      runtime: {
        id: "ext-bfcache-id",
        sendMessage: vi.fn(),
        onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
      },
    };
    window.dispatchEvent(persistedEvent);
    expect(start).toHaveBeenCalledTimes(1);
  });
});

describe("credential control exclusions", () => {
  it.each(["one-time-code", "current-password", "new-password", "section-signin ONE-TIME-CODE webauthn"])(
    "excludes %s even on an otherwise supported input",
    autocomplete => {
      const field = document.createElement("input");
      field.type = "tel";
      field.setAttribute("autocomplete", autocomplete);
      expect(credentialField(field)).toBe(true);
      expect(matchingType(field)).toBeNull();
    },
  );

  it("rechecks a control when its type or purpose changes", () => {
    const field = document.createElement("input");
    field.setAttribute("autocomplete", "email webauthn");
    expect(matchingType(field)).toBe("email");
    field.type = "password";
    expect(matchingType(field)).toBeNull();
    field.type = "email";
    field.setAttribute("autocomplete", "new-password");
    expect(matchingType(field)).toBeNull();
  });
});
