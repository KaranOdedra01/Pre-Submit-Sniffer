/* global chrome, document, XMLHttpRequest, window */
import { chromium, expect } from "@playwright/test";
import { createServer } from "node:http";
import { cp, mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import assert from "node:assert/strict";

const dist = resolve(process.env.PSS_TEST_EXTENSION || "dist");
const root = await mkdtemp(join(tmpdir(), "pss-test-"));
const fixture = join(root, "extension");
const server = createServer((req, res) => {
  req.resume();
  res.setHeader("Content-Type", "text/html");
  res.end(req.method === "POST" ? "ok" : '<input type="email">' +
    (req.headers.host === "parent.invalid" ?
      '<iframe src="http://child.invalid"></iframe><iframe src="http://other.invalid"></iframe>' : ""));
});
await new Promise(r => server.listen(0, "127.0.0.1", r));
// The dashboard needs the worker to serve history before it renders permission status.
async function waitForWorker(profile) {
  const isWorker = worker => worker.url().endsWith("/service-worker.js");
  if (!profile.serviceWorkers().some(isWorker)) {
    await profile.waitForEvent("serviceworker", { predicate: isWorker, timeout: 10000 });
  }
}

let context;
try {
  await cp(dist, fixture, { recursive: true });
  const path = join(fixture, "manifest.json");
  const manifest = JSON.parse(await readFile(path, "utf8"));
  assert.deepEqual(manifest.optional_permissions, ["webRequest"]);
  assert.deepEqual(manifest.permissions, ["activeTab", "scripting", "storage"]);
  assert.equal(manifest.host_permissions, undefined);
  // Preauthorize only two synthetic hosts in the disposable test copy.
  manifest.host_permissions = ["http://parent.invalid/*", "http://child.invalid/*"];
  await writeFile(path, JSON.stringify(manifest));
  const launch = () => chromium.launchPersistentContext(join(root, "profile"), {
    channel: "chromium", headless: true, ignoreDefaultArgs: ["--disable-extensions"],
    args: ["--load-extension=" + fixture, "--enable-unsafe-extension-debugging", "--no-proxy-server",
      "--host-resolver-rules=MAP *.invalid 127.0.0.1:" + server.address().port],
  });
  context = await launch();
  await waitForWorker(context);
  const client = await context.browser().newBrowserCDPSession();
  const {id} = (await client.send("Extensions.getExtensions")).extensions[0];
  let ui = await context.newPage();
  await ui.goto("chrome-extension://" + id + "/dashboard.html");
  const permission = () => ui.evaluate(() => chrome.permissions.contains({ permissions: ["webRequest"] }));
  assert.equal(await permission(), false);
  await expect(ui.getByText("Browser permission is off.")).toBeVisible();
  await ui.getByRole("button", { name: "Enable browser observation" }).click({ timeout: 5000 });
  await expect.poll(permission).toBe(true);
  // A fresh Chrome profile may start sending webRequest events only after restart.
  await context.close();
  context = await launch();
  await waitForWorker(context);
  ui = await context.newPage();
  await ui.goto("chrome-extension://" + id + "/dashboard.html");
  assert.equal(await permission(), true);
  await expect(ui.getByText(/^Listener registered\./)).toBeVisible();
  await ui.evaluate(() => chrome.runtime.sendMessage({ type: "SYNC_ORIGIN_PERMISSIONS" }));
  const page = context.pages()[0];
  await page.goto("http://parent.invalid/");
  const ready = () => ui.evaluate(async () =>
    (await chrome.storage.session.get("pss_m1_session_v1")).pss_m1_session_v1?.readyNetworkFrames || []);
  const wait = { timeout: 10000, intervals: [50, 100, 250, 500] };
  await expect.poll(async () => (await ready()).map(f => f.pageOrigin).sort(), wait)
    .toEqual(["http://child.invalid", "http://parent.invalid"]);
  const frames = await ready();
  const child = page.frame({ url: /child\.invalid/ });
  const other = page.frame({ url: /other\.invalid/ });
  const history = () => ui.evaluate(async () =>
    (await chrome.runtime.sendMessage({ type: "PSS_HISTORY" })).networkEvents);
  async function waitForHooks(target) {
    await expect.poll(() => ui.evaluate(async ({tabId, documentId}) => {
      try {
        return await chrome.tabs.sendMessage(tabId, "PSS_HEALTH", {documentId});
      } catch {
        return "waiting for content script";
      }
    }, target), wait).toBe("Page hooks reported ready");
  }
  async function send(frame, target) {
    const edits = () => ui.evaluate(async id =>
      (await chrome.runtime.sendMessage({type: "PSS_HISTORY"})).events
        .filter(e => e.frameId === id && e.eventType === "input").length, target?.frameId);
    if (target) await waitForHooks(target);
    const count = target ? await edits() : 0;
    await frame.locator("input").fill(count % 2 ? "synthetic+next@example.invalid" : "synthetic@example.invalid");
    if (target) await expect.poll(edits, wait).toBeGreaterThan(count);
    await frame.evaluate(async () => {
      await fetch("/private-path?test=private-query", { method: "POST", body: document.querySelector("input").value });
    });
  }
  await send(other);
  let current = frames.find(f => f.frameId > 0);
  const top = frames.find(f => f.frameId === 0);
  assert.ok(current?.documentId && top?.documentId);
  await send(child, current);
  await send(page, top);
  await expect.poll(async () => (await history()).filter(e => e.browserObservation).length).toBe(2);
  await expect(ui.getByText(/^This worker received request metadata/)).toBeVisible();
  await expect(ui.getByText("Page matches with browser metadata · 2 / 2")).toBeVisible();
  assert.equal((await history()).length, 2);
  for (const event of await history()) {
    assert.equal(event.frameId, frames.find(f => f.pageOrigin === event.pageOrigin).frameId);
    assert.equal(event.frameId === 0, event.pageOrigin === "http://parent.invalid");
    assert.equal(event.destinationOrigin, event.pageOrigin);
    assert.equal(event.evidence.category, "email");
    assert.equal(event.trustProvenance, "main_world_untrusted_page_telemetry");
  }
  const cdp = await context.browser().newBrowserCDPSession();
  const started = () => ui.evaluate(async () =>
    (await chrome.runtime.sendMessage({ type: "GET_EXTENSION_STATUS" })).serviceWorkerStartedAt);
  async function stopWorker() {
    const previous = await started();
    const worker = (await cdp.send("Target.getTargets")).targetInfos.find(
      t => t.type === "service_worker" && t.url.startsWith("chrome-extension://" + id + "/"));
    assert.ok(worker);
    await cdp.send("Target.closeTarget", { targetId: worker.targetId });
    await expect.poll(async () => (await cdp.send("Target.getTargets")).targetInfos
      .some(t => t.targetId === worker.targetId), wait).toBe(false);
    return previous;
  }
  const before = await stopWorker();
  // No status check or dashboard refresh before these first requests.
  await child.evaluate(() => {
    const body = document.querySelector("input").value;
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/xhr");
    xhr.send(body);
    navigator.sendBeacon("/beacon", body);
  });
  await expect.poll(async () => (await history()).filter(e => e.browserObservation)
    .map(e => e.requestApi).sort()).toEqual(["fetch", "fetch", "sendBeacon", "xhr"]);
  assert.ok(await started() > before);
  await ui.getByRole("button", { name: "Recheck status" }).click();
  await expect(ui.getByText(/^This worker received request metadata/)).toBeVisible();
  await page.bringToFront();
  for (const path of ["next", "again", "last"]) {
    await child.goto("http://child.invalid/" + path);
    const old = current;
    await expect.poll(async () => {
      const candidates = (await ready()).filter(f => f.tabId === old.tabId && f.frameId === old.frameId);
      if (candidates.length !== 1) return "missing or duplicate frame";
      const next = candidates[0];
      if (!next.documentId || next.documentId === old.documentId) return "old document";
      if (next.pageOrigin !== old.pageOrigin) return "unexpected origin";
      current = next;
      return "replacement registered";
    }, wait).toBe("replacement registered");
    await waitForHooks(current);
    await expect.poll(async () => (await ready()).some(f =>
      f.tabId === top.tabId && f.frameId === 0 && f.documentId === top.documentId), wait).toBe(true);
    await waitForHooks(top);
  }
  await send(child, current);
  await expect.poll(async () => (await history()).filter(e => e.browserObservation).length).toBe(5);
  const previous = await stopWorker();
  await ui.getByRole("button", { name: "Recheck status" }).click();
  await expect(ui.getByText(/^Listener registered\./)).toBeVisible();
  assert.ok(await started() > previous);
  await expect(ui.getByText("Page matches with browser metadata · 5 / 5")).toBeVisible();
  await ui.getByRole("button", { name: "Disable browser observation" }).click();
  await expect.poll(permission).toBe(false);
  await expect(ui.getByText("Browser permission is off.")).toBeVisible();
  await send(child, current);
  await expect.poll(async () => (await history()).length).toBe(6);
  await page.waitForTimeout(1200);
  assert.equal((await history()).filter(e => e.browserObservation).length, 5);
  await expect(ui.getByText("Page matches with browser metadata · 5 / 6")).toBeVisible();
  const website = ui.getByLabel("Website", { exact: true });
  await website.selectOption("http://child.invalid");
  await expect(ui.getByText("Page matches with browser metadata · 4 / 5")).toBeVisible();
  await expect(ui.getByText("Uninspected attempts · 0 / 5")).toBeVisible();
  await website.selectOption("http://parent.invalid");
  await expect(ui.getByText("Page matches with browser metadata · 1 / 1")).toBeVisible();
  // Switching sites must unmount all controls for the previous origin.
  await expect(ui.getByRole("button", {name:"Add rule", exact:true})).toHaveCount(1);
  await expect(ui.getByLabel("Destination address")).toHaveCount(1);
  await ui.getByRole("button", { name: "Recheck status" }).click();
  await expect(ui.getByText("Browser permission is off.")).toBeVisible();
  assert.equal(await permission(), false);
  await ui.getByRole("button", { name: /^Browser metadata / }).click();
  const row = ui.locator(".activity-row").first();
  await row.locator("summary").click();
  await expect(row.locator(".evidence-steps time")).toHaveCount(2);
  await expect(row.locator(".evidence-sources")).toContainText("Chrome observed matching request metadata");
  await expect(row.locator(".evidence-sources")).toContainText("Recent edits support");
  if (process.env.PSS_STORE_CAPTURE) {
    await ui.setViewportSize({width:1280, height:800});
    await row.locator("summary").evaluate(el => el.scrollIntoView({block:"start"}));
    await ui.evaluate(() => window.scrollBy(0, -150));
    await ui.screenshot({path:"docs/store/investigation.png", animations:"disabled"});
    await ui.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await ui.screenshot({path:"docs/store/controls.png", animations:"disabled"});
  }
  assert.doesNotMatch(await row.innerText(), /synthetic@|private-path|private-query/);
  const stored = await ui.evaluate(async () => JSON.stringify([await chrome.storage.local.get(), await chrome.storage.session.get()]));
  assert.doesNotMatch(stored, /synthetic(?:\+next)?@|private-query|private-path|other\.invalid/);
  // Removing browser observation must not grant new hosts or disable the
  // independently authorized parent. Recheck after the worker has restarted.
  const grants = await ui.evaluate(() => chrome.permissions.getAll());
  assert.equal(grants.permissions.includes("webRequest"), false);
  assert.equal(grants.origins.includes("http://other.invalid/*"), false);
  assert.ok(grants.origins.includes("http://parent.invalid/*"));
  await other.goto("http://other.invalid/recheck");
  await send(other);
  await send(page, top);
  await expect.poll(async () => (await history()).length, wait).toBe(7);
  assert.equal((await history()).at(-1).pageOrigin, "http://parent.invalid");
  assert.equal((await history()).some(e => e.pageOrigin === "http://other.invalid"), false);
  assert.equal((await ready()).some(f => f.pageOrigin === "http://other.invalid"), false);
  console.log("Browser observation and authorized cross-origin iframe checks passed");
} finally {
  await context?.close();
  server.close();
  await rm(root, { recursive: true, force: true });
}
