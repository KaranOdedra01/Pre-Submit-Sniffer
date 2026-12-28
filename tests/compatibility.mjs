/* global chrome, document, window, XMLHttpRequest */
import { createServer } from "node:http";
import { chromium, expect } from "@playwright/test";
import { resolve } from "node:path";
import assert from "node:assert/strict";

const channel = process.argv[2] || "chromium";
const live = process.argv.includes("--live");
assert(["chrome", "msedge", "chromium"].includes(channel));
const context = await chromium.launchPersistentContext("", {
  channel, headless: true, ignoreDefaultArgs: ["--disable-extensions"],
  args: ["--enable-unsafe-extension-debugging"],
});
let receipts = 0;
const server = createServer((req, res) => {
  if (req.method === "POST") {
    req.resume();
    req.on("end", () => res.end(String(++receipts)));
    return;
  }
  res.setHeader("Content-Type", "text/html");
  res.setHeader("Content-Security-Policy", "default-src 'self'; object-src 'none'");
  res.end('<form><input autocomplete="email webauthn"><input type=password autocomplete="current-password webauthn"></form>');
});
try {
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  console.log(channel, context.browser().version());
  const client = await context.browser().newBrowserCDPSession();
  const manager = await context.newPage();
  await manager.goto(channel === "msedge" ? "edge://extensions/" : "chrome://extensions/");
  const dev = manager.locator("#devMode");
  if (await dev.count() || channel !== "msedge") {
    await dev.waitFor({timeout: 5000});
    if (!(await dev.evaluate(el => el.checked)) && await dev.getAttribute("aria-pressed") !== "true")
      await dev.click();
  }
  await manager.close();
  const {id} = await client.send("Extensions.loadUnpacked", {path: resolve(process.env.PSS_TEST_EXTENSION || "dist")});
  const regular = context.pages()[0];
  const ui = await context.newPage();
  const sites = live ? [
    ["https://www.selenium.dev/selenium/web/web-form.html", "input[name=my-text]"],
    ["https://www.wikipedia.org/", "#searchInput"],
    ["https://github.com/KaranOdedra01/Pre-Submit-Sniffer/blob/main/docs/privacy-policy.md", "article"],
  ] : [];
  sites.unshift(["http://127.0.0.1:" + server.address().port, "input"]);
  sites.splice(1, 0, [sites[0][0] + "/limited", "input", true]);
  for (const [url, selector, limited] of sites) {
    const page = limited ? await context.newPage() : regular;
    const origin = new URL(url).origin;
    console.log("Checking", origin);
    const response = await page.goto(url, {waitUntil: "domcontentloaded"});
    assert(response.ok() && new URL(page.url()).origin === origin);
    if (limited) await page.evaluate(() => {
      window.savedOpen = XMLHttpRequest.prototype.open;
      Object.defineProperty(XMLHttpRequest.prototype, "send", { writable: false });
      Object.defineProperty(window, "WebSocket", { value: undefined });
      Object.defineProperty(window.Navigator.prototype, "sendBeacon", {
        get() { throw new Error("fixture"); },
      });
    });
    const element = page.locator(selector).first();
    await expect(element).toBeVisible();
    const before = await element.evaluate(el => [el.tagName, el.disabled, el.value?.length]);
    await page.bringToFront();
    const {targetInfos} = await client.send("Target.getTargets", {filter: [{type: "tab"}, {exclude: true}]});
    const target = targetInfos.find(t => t.url === page.url());
    assert(target);
    await client.send("Extensions.triggerAction", {id, targetId: target.targetId});
    await ui.goto("chrome-extension://" + id + "/popup.html");
    await ui.getByText("Activate on this tab").click({timeout: 6000});
    await expect(ui.getByText("Monitoring Active", {exact:true})).toBeVisible();
    await expect(ui.locator(".network-health")).toContainText(limited ? "XHR, sendBeacon, WebSocket" : "Checking requests");
    await expect(element).toBeVisible();
    assert.deepEqual(await element.evaluate(el => [el.tagName, el.disabled, el.value?.length]), before);
    if (selector !== "article") {
      await element.focus();
      await expect(element).toBeFocused();
    } else await expect(element).toContainText("Privacy and data controls");
    const history = () => ui.evaluate(() => chrome.runtime.sendMessage({type:"PSS_HISTORY"}));
    if (selector === "input") {
      assert.equal(page.url(), origin + (limited ? "/limited" : "/"));
      const synthetic = "compatible@example.invalid";
      await element.fill(synthetic);
      const result = await page.evaluate(async () => {
        const body = JSON.stringify({contact: document.querySelector("input").value});
        return (await fetch("/check", {method: "POST", body})).text();
      });
      assert.equal(result, limited ? "2" : "1");
      await expect.poll(async () => (await history()).networkEvents.filter(e =>
        e.pageOrigin === origin && e.destinationOrigin === origin &&
        e.evidence?.category === "email" && e.evidence.action === "observed").length).toBe(limited ? 2 : 1);
      assert(!JSON.stringify(await history()).includes(synthetic));
    }
    assert((await history()).networkEvents.every(e => e.evidence?.action !== "cancelled"));
    if (limited) {
      assert(await page.evaluate(() => XMLHttpRequest.prototype.open === window.savedOpen));
      await page.evaluate(() => window.dispatchEvent(new Event("pss:dispose")));
      await expect(ui.locator(".network-health")).toContainText("No response from request checks.");
      await page.close();
    }
    console.log("Passed", origin, limited ? "restricted APIs and disposal" : "");
  }
} finally {
  server.close();
  await context.close();
}
