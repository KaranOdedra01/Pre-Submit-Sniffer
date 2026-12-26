import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createPrivacyAlerts } from "../extension/src/content/privacy-alert";
import type { ContentNetworkAttempt } from "../extension/src/shared/types";
const attempt: ContentNetworkAttempt = {
  eventId: "example_1",
  sequence: 1,
  requestApi: "fetch",
  method: "POST",
  destinationOrigin: "https://receiver.invalid",
  payloadType: "json_like",
  inspectionStatus: "inspected_metadata",
  bodyByteLength: null,
  timestamp: 1,
  evidence: { category: "email", timing: "before", action: "observed" },
};
let alerts: ReturnType<typeof createPrivacyAlerts>;
let panel: ShadowRoot | undefined;
beforeEach(() => {
  vi.useFakeTimers();
  panel = undefined;
  vi.stubGlobal(
    "CSSStyleSheet",
    class {
      replaceSync() {}
    },
  );
  // eslint-disable-next-line @typescript-eslint/unbound-method -- preserve the host via call
  const attach = Element.prototype.attachShadow;
  vi.spyOn(Element.prototype, "attachShadow").mockImplementation(function (
    this: Element,
    init: ShadowRootInit,
  ) {
    panel = attach.call(this, init);
    return panel;
  });
  alerts = createPrivacyAlerts();
});
afterEach(() => {
  alerts.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
it("skips unrelated calls, activity after submit and muted matches", () => {
  alerts.show({
    ...attempt,
    evidence: { category: "none", timing: "unknown", action: "observed" },
  });
  alerts.show({
    ...attempt,
    evidence: { category: "none", timing: "submit_seen", action: "observed" },
  });
  alerts.configure("ui-muteAlerts", true);
  alerts.show(attempt);
  expect(panel).toBeUndefined();
});
it("groups a burst and expires twelve seconds after the latest match", () => {
  alerts.show(attempt);
  const first = panel;
  vi.advanceTimersByTime(8000);
  alerts.show(attempt);
  expect(first).toBe(panel);
  expect(panel?.textContent).toContain("Latest of 2");
  vi.advanceTimersByTime(11999);
  expect(panel?.host.isConnected).toBe(true);
  vi.advanceTimersByTime(1);
  expect(panel?.host.isConnected).toBe(false);
});
it("keeps expanded details visible and removes them when muted", () => {
  alerts.show({
    ...attempt,
    destinationOrigin: null,
    evidence: { category: "card", timing: "before", action: "unverified" },
  });
  expect(panel?.textContent).toContain("unknown address");
  expect(panel?.textContent).toContain("could not fully check");
  panel?.querySelector("button")?.click();
  vi.advanceTimersByTime(25000);
  expect(panel?.host.isConnected).toBe(true);
  alerts.configure("ui-muteAlerts", true);
  expect(panel?.host.isConnected).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
});

it("labels a listed destination only on a matching alert", () => {
  const event = { ...attempt, destinationOrigin: "https://api.segment.io" };
  alerts.show({
    ...event,
    evidence: { action: "observed", timing: "unknown", category: "none" },
  });
  expect(panel).toBeUndefined();
  alerts.show(event);
  expect(panel?.textContent).toContain("Segment / Analytics");
  alerts.show(attempt);
  expect(panel?.textContent).not.toContain("Segment");
});
