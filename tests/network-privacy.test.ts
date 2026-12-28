import { afterEach, expect, it, vi } from "vitest";
import { connectNetwork } from "../extension/src/content/network";
import { plausibleReport } from "../extension/src/shared/policy";
import { isContentNetworkAttempt } from "../extension/src/shared/validation";
import type { ContentNetworkAttempt } from "../extension/src/shared/types";

const sample: ContentNetworkAttempt = {
  requestApi: "fetch",
  eventId: "page_attempt",
  method: "POST",
  destinationOrigin: "https://synthetic.invalid",
  payloadType: "text",
  bodyByteLength: 10,
  inspectionStatus: "inspected_metadata",
  sequence: 1,
  timestamp: 1,
  evidence: { category: "email", timing: "before", action: "allowed" },
};

it("rejects inconsistent page evidence before recording", () => {
  const observed = { ...sample, evidence: { category: "email", timing: "before", action: "observed" } } as const;
  expect(plausibleReport(observed, "strict")).toBe(false);
  expect(plausibleReport(observed, "warn")).toBe(false);
  expect(plausibleReport(observed, "monitor")).toBe(true);
  expect(plausibleReport({ ...observed, requestApi: "websocket", method: "SEND" }, "strict")).toBe(true);
  for (const change of [
    { method: "SEND" }, { requestApi: "sendBeacon", method: "GET" },
    { requestApi: "xhr", method: "HEAD" }, { payloadType: "none" },
    { payloadType: "blob" }, { coverageFlags: ["wrapper_tampered"] },
    { coverageFlags: ["destination_unverified"] },
    { evidence: { ...observed.evidence, categories: ["email", "phone"], editIds: ["evt_000001", "evt_000001"] } },
  ]) expect(isContentNetworkAttempt({ ...observed, ...change })).toBe(false);
  expect(isContentNetworkAttempt({ ...observed, requestApi: "xhr", method: "GET",
    payloadType: "none", bodyByteLength: 0 })).toBe(true);
});

it("checks decisions against the current mode, rule and inspected payload", () => {
  expect(plausibleReport(sample, "monitor", "allow")).toBe(false);
  expect(plausibleReport(sample, "warn")).toBe(true);
  expect(plausibleReport(sample, "warn", "cancel")).toBe(false);
  expect(plausibleReport(sample, "strict", "allow")).toBe(true);
  expect(plausibleReport(sample, "strict")).toBe(false);
  expect(plausibleReport({ ...sample, payloadType: "blob", inspectionStatus: "uninspected_binary" }, "warn")).toBe(false);
  expect(plausibleReport({ ...sample, coverageFlags: ["wrapper_tampered"] }, "warn")).toBe(false);
  expect(plausibleReport({ ...sample, requestApi: "websocket" }, "warn")).toBe(false);
});

let stop: (() => void) | undefined;
afterEach(() => {
  stop?.();
  stop = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("reserves room for matches during bursts and recovers after failed sends", async () => {
  const clock = vi.spyOn(performance, "now").mockReturnValue(0);
  const saved: ContentNetworkAttempt[] = [];
  let fail = true;
  let health = "";
  let check = () => { health = ""; };
  vi.stubGlobal("chrome", { runtime: {
    id: "test",
    onMessage: {
      addListener(listener: (message: string, sender: {id: string}, reply: (text: string) => void) => void) {
        check = () => { listener("PSS_HEALTH", {id: "test"}, text => { health = text; }); };
      },
      removeListener: vi.fn(),
    },
    sendMessage(msg: {type: string; attempt: ContentNetworkAttempt}) {
      if (msg.type === "PSS_PREFERENCES") return Promise.resolve({});
      if (msg.type === "PSS_RECORD") {
        if (fail) throw Error("disconnected");
        saved.push(msg.attempt);
      }
      return Promise.resolve(true);
    },
  } });
  window.addEventListener("pss:configure", e => { e.preventDefault(); }, { once: true });
  stop = connectNetwork(() => "evt_000001");
  await Promise.resolve();
  await Promise.resolve();
  let sequence = 0;
  const emit = (matched = false) => {
    window.dispatchEvent(new CustomEvent("pss:attempt", { detail: JSON.stringify({
      ...sample, sequence: ++sequence,
      evidence: { category: matched ? "email" : "none", action: "observed", timing: matched ? "before" : "unknown" },
    }) }));
  };
  for (let i = 0; i < 25; i++) emit();
  check();
  expect(health).toBe("Recording unavailable");
  fail = false;
  for (let i = 0; i < 500; i++) emit();
  for (let i = 0; i < 10; i++) emit(true);
  expect(saved).toHaveLength(20);
  expect(saved.filter(a => a.evidence?.category === "email")).toHaveLength(4);
  await Promise.resolve();
  check();
  expect(health).toBe("Queue full, attempts omitted");
  clock.mockReturnValue(10001);
  for (let i = 0; i < 130; i++) {
    emit();
    await Promise.resolve();
  }
  expect(saved).toHaveLength(128);
  emit(true);
  expect(saved).toHaveLength(129);
  clock.mockReturnValue(20002);
  emit();
  await Promise.resolve();
  check();
  expect(health).toBe("Page hooks reported ready");
  // Advance a synthetic session one minute at a time. Repeated queue recovery
  // must not hide a later wrapper warning or retain stale replay entries.
  const baseline = saved.length;
  window.dispatchEvent(new Event("pss:degraded"));
  for (let minute = 1; minute <= 1440; minute++) {
    clock.mockReturnValue(minute * 60000);
    emit();
    await Promise.resolve();
  }
  expect(saved).toHaveLength(baseline + 1440);
  check();
  expect(health).toBe("Coverage reduced");
  window.dispatchEvent(new CustomEvent("pss:degraded", { detail: "xhr,arbitrary-page-text" }));
  check();
  expect(health).toBe("Coverage reduced");
  window.dispatchEvent(new CustomEvent("pss:degraded", { detail: "websocket,xhr" }));
  check();
  expect(health).toBe("Coverage reduced:xhr,websocket");
});

it("requires a recent category, rejects replays and bounds sustained activity", async () => {
  const clock = vi.spyOn(performance, "now").mockReturnValue(0);
  const records: unknown[] = [];
  const sendMessage = (msg: { type: string }) => {
    if (msg.type === "PSS_PREFERENCES") return Promise.resolve({});
    if (msg.type === "PSS_RECORD") records.push(msg);
    return Promise.resolve(true);
  };
  vi.stubGlobal("chrome", {
    runtime: {
      id: "test",
      sendMessage,
      onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
    },
  });
  window.addEventListener("pss:configure", (e) => { e.preventDefault(); }, { once: true });
  let edited = false;
  stop = connectNetwork((category) => edited && category === "email" ? "evt_000001" : undefined);
  await Promise.resolve();
  await Promise.resolve();
  const emit = (sequence: number) => {
    window.dispatchEvent(new CustomEvent("pss:attempt", {
      detail: JSON.stringify({
        ...sample, sequence,
        evidence: { category: "email", action: "observed", timing: "before" },
      }),
    }));
  };
  emit(1);
  expect(records).toHaveLength(0);
  edited = true;
  emit(1);
  emit(1);
  expect(records).toHaveLength(1);
  for (let i = 2; i <= 125; i++) {
    await Promise.resolve();
    emit(i);
  }
  expect(records).toHaveLength(120);
  clock.mockReturnValue(10000);
  emit(126);
  expect(records).toHaveLength(121);
});

it("recovers health from queue saturation after 10 seconds of quiet without another attempt", async () => {
  const clock = vi.spyOn(performance, "now").mockReturnValue(0);
  let health = "";
  let check = () => {
    health = "";
  };
  vi.stubGlobal("chrome", {
    runtime: {
      id: "test",
      onMessage: {
        addListener(
          listener: (
            message: string,
            sender: { id: string },
            reply: (text: string) => void,
          ) => void,
        ) {
          check = () => {
            listener("PSS_HEALTH", { id: "test" }, (text) => {
              health = text;
            });
          };
        },
        removeListener: vi.fn(),
      },
      sendMessage(msg: { type: string }) {
        if (msg.type === "PSS_PREFERENCES") return Promise.resolve({});
        return Promise.resolve(true);
      },
    },
  });
  window.addEventListener(
    "pss:configure",
    (e) => {
      e.preventDefault();
    },
    { once: true },
  );
  stop = connectNetwork(() => undefined);
  await Promise.resolve();
  await Promise.resolve();
  for (let i = 1; i <= 17; i++) {
    window.dispatchEvent(
      new CustomEvent("pss:attempt", {
        detail: JSON.stringify({
          ...sample,
          sequence: i,
          evidence: { category: "none", action: "observed", timing: "unknown" },
        }),
      }),
    );
  }
  await Promise.resolve();
  check();
  expect(health).toBe("Queue full, attempts omitted");

  clock.mockReturnValue(10000);
  check();
  expect(health).toBe("Page hooks reported ready");
});
