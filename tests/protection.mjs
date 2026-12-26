/* global chrome, window, document, XMLHttpRequest */
import assert from "node:assert/strict";
import { expect } from "@playwright/test";

// Freshly activated loopback document with empty history after reload.
export async function checkProtection(page, popup, hits, site, other) {
  // A plausible report with a synthetic edit must not create user activity.
  await page.evaluate(() => {
    const input = document.querySelector("input");
    input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    window.dispatchEvent(new CustomEvent("pss:attempt", {
      detail: JSON.stringify({
        eventId: "page_attempt", requestApi: "fetch", method: "POST",
        destinationOrigin: window.location.origin, timestamp: Date.now(), sequence: 1,
        payloadType: "text", bodyByteLength: 22, inspectionStatus: "inspected_metadata",
        evidence: { category: "email", action: "observed", timing: "before" },
      }),
    }));
  });
  await page.waitForTimeout(350);
  const clean = await popup.evaluate(() => chrome.runtime.sendMessage({ type: "PSS_HISTORY" }));
  assert.equal(clean.events.length, 0);
  assert.equal(clean.networkEvents.length, 0);
  let count = 0;
  async function nextAttempt() {
    const events = () => popup.evaluate(async () =>
      (await chrome.runtime.sendMessage({ type: "PSS_HISTORY" })).networkEvents);
    await expect.poll(async () => (await events()).length).toBe(++count);
    return (await events()).at(-1);
  }
  const edited = "standalone@example.invalid";
  const send = (path, body) => page.evaluate(async ([url, value]) => {
    try {
      return (await fetch(url, { method: "POST", body: value })).status;
    } catch (error) {
      return error.name;
    }
  }, [path, body]);

  // An application can override values() even though native fetch never calls it.
  for (const kind of ["params", "form"]) {
    const outcome = await page.evaluate(async (type) => {
      const body = type === "params" ? new URLSearchParams() : new FormData();
      body.set("key", "initial");
      const original = body.values.bind(body);
      let calls = 0;
      body.values = () => {
        calls++;
        body.set("key", "changed");
        return original();
      };
      const response = await fetch("/iterator-" + type, { method: "POST", body });
      return [response.status, calls, body.get("key")];
    }, kind);
    assert.deepEqual(outcome, [200, 0, "initial"]);
    assert.equal((await nextAttempt()).evidence.action, "observed");
  }

  const xhrResult = await page.evaluate(async (otherOrigin) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/original");
    let errorName;
    try {
      xhr.open("BAD METHOD", otherOrigin + "/invalid");
    } catch (error) {
      errorName = error.name;
    }
    const done = new Promise((resolve) => { xhr.onloadend = resolve; });
    xhr.send("fixture");
    await done;
    return [errorName, xhr.responseURL];
  }, other);
  assert.deepEqual(xhrResult, ["SyntaxError", site + "/original"]);
  const xhr = await nextAttempt();
  assert.equal(xhr.destinationOrigin, site);
  assert.equal(xhr.method, "POST");
  assert.ok(hits.includes("/original") && !hits.includes("/invalid"));
  await page.evaluate(() => new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.onloadend = () => resolve(true);
    xhr.onreadystatechange = () => {
      if (xhr.readyState === 1) xhr.send("fixture");
    };
    xhr.open("POST", "/during-open");
  }));
  assert.equal((await nextAttempt()).destinationOrigin, site);
  assert.ok(hits.includes("/during-open"));

  await popup.locator(".site-panel select").selectOption("strict");
  await page.waitForFunction(() => !window.dispatchEvent(
    new CustomEvent("pss:live", { cancelable: true, detail: "strict" }),
  ));
  // A page script attempting to downgrade mode via pss:configure must be ignored.
  const downgradePrevented = await page.evaluate(() =>
    !window.dispatchEvent(new CustomEvent("pss:configure", { cancelable: true, detail: "monitor" })),
  );
  assert.equal(downgradePrevented, false);
  await page.evaluate(() => {
    const form = document.querySelector("form");
    form.onsubmit = (event) => event.preventDefault();
    form.requestSubmit();
    const input = document.createElement("input");
    input.id = "standalone";
    input.type = "email";
    document.body.append(input);
    const host = document.createElement("div");
    document.body.append(host);
    const root = host.attachShadow({ mode: "open" });
    root.innerHTML = '<form id="component"><input type="email"><button>Submit</button></form>';
    root.querySelector("form").onsubmit = (event) => event.preventDefault();
  });
  await page.locator("#standalone").fill(edited);
  assert.equal(await send("/early-standalone", edited), "AbortError");
  assert.equal((await nextAttempt()).evidence.action, "cancelled");
  const shadowEmail = "component@example.invalid";
  await page.locator("#component input").fill(shadowEmail);
  assert.equal(await send("/early-component", shadowEmail), "AbortError");
  assert.equal((await nextAttempt()).evidence.timing, "before");
  await page.locator("#component button").click();
  assert.equal(await send("/submitted-component", shadowEmail), 200);
  const submitted = await nextAttempt();
  assert.equal(submitted.evidence.category, "none");
  assert.equal(submitted.evidence.timing, "submit_seen");
  assert.ok(hits.includes("/submitted-component"));
  assert.equal(await send("/unrelated-submit", edited), "AbortError");
  assert.equal((await nextAttempt()).evidence.action, "cancelled");

  await page.evaluate(() => {
    const previous = WebSocket.prototype.send;
    WebSocket.prototype.send = function (...args) {
      return previous.apply(this, args);
    };
  });
  await expect(popup.getByText(/Some request checks stopped/)).toBeVisible();
  await page.locator("[type=email]").first().fill("fresh@example.invalid");
  assert.equal(await send("/independent", "fresh@example.invalid"), "AbortError");
  const independent = await nextAttempt();
  assert.equal(independent.evidence.action, "cancelled");
  assert.ok(!independent.coverageFlags.includes("wrapper_tampered"));
  for (const path of ["/early-standalone", "/early-component", "/unrelated-submit", "/independent"])
    assert.ok(!hits.includes(path));
  console.log("Protection regressions passed: body iterators, XHR rollback and reentrancy, standalone edits, shadow submit and independent fetch");

  await page.evaluate(() => {
    const card = document.createElement("input");
    card.autocomplete = "section-checkout cc-number";
    card.id = "mixed-card";
    document.body.append(card);
    const phone = document.createElement("input");
    phone.autocomplete = "tel";
    phone.id = "mixed-phone";
    document.body.append(phone);
  });
  const card = "4111111111111111";
  const phone = "+91 90000 00000";
  await page.locator("#standalone").fill("other@example.invalid");
  await page.locator("#mixed-card").fill(card);
  await page.locator("#mixed-phone").fill(phone);
  const body = JSON.stringify({ contact: ["fresh@example.invalid", "+919000000000"], card });
  assert.equal(await send("/mixed", body), "AbortError");
  const mixed = await nextAttempt();
  assert.deepEqual(mixed.evidence.categories, ["card", "email", "phone"]);
  assert.equal(mixed.evidence.category, "card");
  assert.equal(mixed.evidence.editIds[1], null);
  assert.equal(mixed.evidence.action, "cancelled");
  await expect.poll(async () => {
    const state = await popup.evaluate(() => chrome.runtime.sendMessage({type: "PSS_HISTORY"}));
    return mixed.evidence.editIds.filter(Boolean).map((id) =>
      state.events.find((event) => event.eventId === id && event.frameId === mixed.frameId &&
        event.tabId === mixed.tabId && event.eventType === "input")?.sensitivityHint);
  }).toEqual(["card_like", "tel"]);
  assert.equal(await send("/not-mixed", "prefix" + card), 200);
  assert.equal((await nextAttempt()).evidence.category, "none");
  assert.ok(!hits.includes("/mixed") && hits.includes("/not-mixed"));
  const nested = new URLSearchParams({ data: JSON.stringify({ details: [card] }) }).toString();
  assert.equal(await send("/nested", nested), "AbortError");
  assert.equal((await nextAttempt()).evidence.category, "card");
  assert.ok(!hits.includes("/nested"));
  for (const raw of ["-" + card, "41111111111111.11", "https://example.invalid/?value=" + card]) {
    assert.equal(await send("/lookalike", raw), 200);
    assert.equal((await nextAttempt()).evidence.category, "none");
  }
  for (const raw of ["{broken", "x".repeat(65537)]) {
    assert.equal(await send("/incomplete", raw), 200);
    const event = await nextAttempt();
    assert.equal(event.inspectionStatus, "uninspected_opaque");
    assert.equal(event.evidence.action, "unverified");
  }
  await page.evaluate(value => new Promise(resolve => {
    const request = new XMLHttpRequest();
    request.open("GET", "/bodyless");
    request.onloadend = () => resolve(true);
    request.send(value);
  }), card);
  const bodyless = await nextAttempt();
  assert.equal(bodyless.payloadType, "none");
  assert.equal(bodyless.bodyByteLength, 0);
  assert.equal(bodyless.evidence.category, "none");
  assert.equal(bodyless.evidence.action, "observed");
  console.log("Nested form match, numeric and URL negatives, incomplete bodies and bodyless XHR passed");
  await page.locator("#mixed-card").fill(card);
  const burst = await page.evaluate(async value => {
    const ordinary = Array.from({ length: 80 }, () =>
      fetch("/burst", { method: "POST", body: "unrelated" }).then(r => r.status));
    const protectedCall = fetch("/burst-match", { method: "POST", body: value })
      .then(r => r.status, error => error.name);
    return [await protectedCall, await Promise.all(ordinary)];
  }, card);
  assert.equal(burst[0], "AbortError");
  assert.ok(burst[1].every(status => status === 200));
  assert.equal(hits.filter(path => path === "/burst").length, 80);
  assert.ok(!hits.includes("/burst-match"));
  const burstEvents = () => popup.evaluate(async offset =>
    (await chrome.runtime.sendMessage({ type: "PSS_HISTORY" })).networkEvents.slice(offset), count);
  await expect.poll(async () => (await burstEvents()).length, { timeout: 15000 }).toBe(17);
  const retained = await burstEvents();
  count += retained.length;
  assert.equal(retained.filter(e => e.evidence.category === "card" && e.evidence.action === "cancelled").length, 1);
  assert.equal(retained.filter(e => e.evidence.category === "none").length, 16);
  console.log("Burst passed: 80 ordinary POSTs reached loopback, 16 ordinary reports and the Strict cancellation retained");
  await page.evaluate(() => {
    for (let i = 0; i < 17; i++) {
      const el = document.createElement("input");
      el.type = "email";
      el.className = "many-field";
      document.body.append(el);
    }
  });
  for (let i = 0; i < 17; i++) {
    await page.locator(".many-field").nth(i).fill(`extra${String(i)}@example.invalid`);
  }
  assert.equal(await send("/seventeenth-field", "extra16@example.invalid"), "AbortError");
  assert.equal((await nextAttempt()).evidence.action, "cancelled");
  assert.ok(!hits.includes("/seventeenth-field"));
  const saved = await popup.evaluate(async () => JSON.stringify(await chrome.storage.local.get()));
  for (const value of [card, phone, "+919000000000", "fresh@example.invalid", "extra16@example.invalid"])
    assert.ok(!saved.includes(value));
  console.log("Mixed categories, ambiguous email, field links, negative control and storage scan passed");
}
