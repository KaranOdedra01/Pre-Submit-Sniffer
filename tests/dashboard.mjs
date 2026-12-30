/* global chrome, document */
import { chromium, expect } from "@playwright/test";
import { resolve } from "node:path";
import assert from "node:assert/strict";

const dist = resolve(process.env.PSS_TEST_EXTENSION || "dist");
const context = await chromium.launchPersistentContext("", {
  channel: "chromium", headless: true, ignoreDefaultArgs: ["--disable-extensions"],
  args: ["--load-extension=" + dist, "--enable-unsafe-extension-debugging"],
});
try {
  const client = await context.browser().newBrowserCDPSession();
  const { id } = (await client.send("Extensions.getExtensions")).extensions[0];
  const page = context.pages()[0];
  const errors = [];
  page.on("pageerror", error => errors.push(error.name));
  page.setDefaultTimeout(7000);
  await page.goto("chrome-extension://" + id + "/dashboard.html");
  await expect(page.locator("#activity-feed")).toBeVisible();
  await page.evaluate(async () => {
    const state = await chrome.runtime.sendMessage({type: "PSS_HISTORY"});
    const now = Date.now();
    const common = i => ({
      schemaVersion: 1, pageOrigin: "https://synthetic.invalid", tabId: 1,
      frameId: 0, timestamp: now - i * 1000, sequence: i + 1,
    });
    state.events = Array.from({length: 500}, (_, i) => ({
      ...common(i), eventId: "field_" + String(i).padStart(5, "0"),
      fieldId: "f_" + (i + 1), eventType: "input", fieldType: "email",
      controlKind: "input", sensitivityHint: "email", inShadowDom: false,
    }));
    state.networkEvents = Array.from({length: 500}, (_, i) => ({
      ...common(i), eventId: "attempt_" + String(i).padStart(5, "0"),
      requestApi: i % 2 ? "xhr" : "fetch", method: "POST",
      destinationOrigin: "https://" + "d".repeat(48) + i + ".invalid",
      payloadType: "text", bodyByteLength: 18, isThirdParty: "unknown",
      inspectionStatus: "inspected_metadata", trustProvenance: "main_world_untrusted_page_telemetry",
      evidence: {category: "email", timing: "before", action: i % 4 ? "observed" : "cancelled"},
    }));
    await chrome.storage.session.set({pss_m1_state_v1: state});
  });
  const feed = page.locator("#activity-feed");
  const rows = feed.locator(".activity-row");
  const range = feed.getByRole("status").filter({ hasText: /^Showing / });
  await expect(range).toHaveText("Showing 1–25 / 1000");
  await expect(rows).toHaveCount(25);
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Skip to activity" })).toBeFocused();
  await expect(page.locator(".skip-feed")).toHaveCSS("clip-path", "none");
  await page.keyboard.press("Enter");
  await expect(feed).toBeFocused();
  await expect(page.locator(".skip-feed")).toHaveCSS("clip-path", "inset(50%)");
  const next = feed.getByRole("button", { name: "Next page" });
  await next.focus();
  await page.keyboard.press("Enter");
  await expect(next).toBeFocused();
  await expect(range).toHaveText("Showing 26–50 / 1000");
  await feed.getByRole("combobox", { name: "Activity page" }).selectOption("39");
  await expect(range).toHaveText("Showing 976–1000 / 1000");
  await expect(next).toHaveAttribute("aria-disabled", "true");
  const api = feed.getByRole("combobox", { name: "Request API" });
  const outcome = feed.getByRole("combobox", { name: "Request outcome" });
  await api.selectOption("xhr");
  await outcome.selectOption("cancelled");
  await expect(range).toHaveText("Showing 0–0 / 0");
  await expect(feed.getByText("No activity in this view")).toBeVisible();
  await api.selectOption("fetch");
  await expect(range).toHaveText("Showing 1–25 / 125");
  await next.click();
  await page.getByRole("button", { name: "Save report", exact: true }).click();
  await page.getByLabel(/Daily totals only/).uncheck();
  await page.getByLabel("Include individual events in JSON").check();
  const download = page.waitForEvent("download");
  await page.getByText("Download JSON").click();
  let text = "";
  for await (const chunk of await (await download).createReadStream()) text += chunk.toString();
  const report = JSON.parse(text);
  assert.equal(report.events.length, 125);
  assert.equal(report.comparison.destinations.length, 125);
  assert.equal(report.comparison.later.attempts, 125);
  assert.deepEqual(report.comparison.destinations.map(d => d.origin).sort(),
    report.events.map(e => e.destinationOrigin).sort());
  await expect(page.locator(".comparison tbody").last().locator("td:last-child")).toHaveCount(5);
  assert.doesNotMatch(text, /eventId|fieldId|tabId|frameId|editIds/);
  assert.match(report.scope.filter, /fetch · Reported stopped/);
  assert.ok(report.events.every(e => e.requestApi === "fetch" && e.evidence.action === "cancelled"));
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await feed.getByRole("button", { name: "Reset filters" }).click();
  await expect(range).toHaveText("Showing 1–25 / 1000");
  await page.getByLabel("Website", {exact: true}).selectOption("https://synthetic.invalid");
  await expect(page.locator(".places button")).toHaveCount(12);
  await expect(page.locator("select[aria-label^='Rule for ']")).toHaveCount(12);
  const decisions = feed.getByRole("button", {name: /^Protection decisions /});
  await decisions.click();
  await expect(range).toHaveText("Showing 1–25 / 125");
  await expect(feed).toContainText("History cannot tell");
  await feed.getByRole("button", { name: "Reset filters" }).click();
  const address = page.getByLabel("Destination address", { exact: true });
  await address.fill("https://rules.invalid/path?synthetic=1");
  const add = page.getByRole("button", {name: "Add rule", exact: true});
  await add.click();
  const saved = page.getByLabel("Rule for https://rules.invalid", {exact: true});
  await expect(saved).toHaveValue("cancel");
  await address.fill("https://rules.invalid/other");
  await page.getByLabel("New rule action").selectOption("allow");
  await add.click();
  await expect(page.getByText(/A different rule exists/)).toBeVisible();
  await expect(saved).toHaveValue("cancel");
  await page.getByRole("button", {name: "Reset site rules"}).click();
  await expect(saved).toHaveValue("cancel");
  await page.getByRole("button", {name: "Confirm reset"}).click();
  await expect(saved).toHaveCount(0);
  await expect(page.getByLabel("Rule for https://" + "d".repeat(48) + "1.invalid", {exact:true})).toBeVisible();
  await address.fill("");
  await page.locator(".api-summary summary").click();
  const apiTable = page.getByRole("table", {name: "Checks by API"});
  await expect(apiTable.getByRole("columnheader")).toHaveText(["Request API", "Requests", "Matches", "Unverified"]);
  await expect(apiTable.getByRole("rowheader")).toHaveText(["fetch", "xhr", "sendBeacon", "websocket"]);
  await page.getByRole("button", { name: "Larger text" }).click();
  await page.getByRole("button", { name: "Dark mode" }).click();
  await page.getByRole("button", { name: "Advanced" }).click();
  await rows.nth(1).locator("summary").click();
  await expect(rows.nth(1).locator(".investigation")).toBeVisible();
  for (const [width, lang] of [[320, "en"], [320, "hi"], [320, "gu"], [375, "en"], [768, "en"], [1280, "en"]]) {
    await page.locator(".language-picker select").first().selectOption(lang);
    await expect(page.locator("html")).toHaveAttribute("lang", lang);
    await expect(rows.nth(1).locator(".investigation h4").first()).toHaveText(
      { en: "Event timeline", hi: "घटनाक्रम", gu: "ઘટનાક્રમ" }[lang]);
    await expect(rows.nth(1).locator(".evidence-steps time")).toHaveCount(1);
    await page.setViewportSize({ width, height: 760 });
    const overflow = await page.evaluate(() => {
      const nodes = [document.documentElement, ...document.querySelectorAll(
        ".api-summary,.feed,.rows,.places,.request-filters,.page-controls,.investigation,.evidence-steps,.evidence-sources")];
      return nodes.filter(el => el.scrollWidth > el.clientWidth + 1)
        .map(el => [el.tagName, el.className, el.scrollWidth, el.clientWidth]);
    });
    assert.deepEqual(overflow, [], "Overflow at " + width + "px " + lang + " " + JSON.stringify(overflow));
    if (process.env.PSS_DASHBOARD_PREVIEW && lang === "en" && (width === 320 || width === 1280))
      await feed.screenshot({ path: resolve(process.env.PSS_DASHBOARD_PREVIEW, "activity-" + width + ".png") });
  }
  await page.getByRole("combobox", { name: "Destination page" }).selectOption("1");
  await page.locator(".places button").first().click();
  await expect(range).toHaveText("Showing 1–1 / 1");
  await page.evaluate(async () => {
    const state = await chrome.runtime.sendMessage({type:"PSS_HISTORY"});
    await chrome.storage.session.set({pss_m1_state_v1:{...state, networkEvents:[]}});
  });
  await expect(range).toHaveText("Showing 0–0 / 0");
  await feed.getByRole("button", { name:"Reset filters" }).click();
  await expect(range).toHaveText("Showing 1–25 / 500");
  assert.deepEqual(errors, []);
  console.log("Dashboard passed: 1000 events, bounded rows and rules, keyboard paging, scoped export, stale destination and responsive layouts");
} finally {
  await context.close();
}
