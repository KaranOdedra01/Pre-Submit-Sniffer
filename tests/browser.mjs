/* global chrome, window, document, XMLHttpRequest */
import { createHash } from "node:crypto";
import { chromium, expect } from "@playwright/test";
import { createServer } from "node:http";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import { checkProtection } from "./protection.mjs";
const hits = [];
const server = createServer((req, res) => {
  if (req.method === "POST") {
    hits.push(req.url.split("?")[0]);
    req.resume();
    res.end("ok");
    return;
  }
  res.setHeader("Content-Type", "text/html");
  res.end(
    "<form><input type=email><input type=password><button>Send</button></form><form><input type=tel></form>",
  );
});
server.on("upgrade", (req, socket) => {
  const accept = createHash("sha1")
    .update(
      req.headers["sec-websocket-key"] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11",
    )
    .digest("base64");
  socket.write(
    "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " +
      accept +
      "\r\n\r\n",
  );
  socket.once("data", () => {
    hits.push("/socket");
    socket.end();
  });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const origin = "http://127.0.0.1:" + server.address().port;
const second = createServer(server.listeners("request")[0]);
second.on("upgrade", server.listeners("upgrade")[0]);
await new Promise((r) => second.listen(0, "127.0.0.1", r));
const payment = "http://127.0.0.1:" + second.address().port;
const dist = resolve(process.env.PSS_TEST_EXTENSION || "dist");
const context = await chromium.launchPersistentContext("", {
  channel: "chromium",
  headless: true,
  ignoreDefaultArgs: ["--disable-extensions"],
  args: ["--enable-unsafe-extension-debugging"],
});
try {
  console.log(context.browser().version());
  const browserClient = await context.browser().newBrowserCDPSession();
  const manager = await context.newPage();
  await manager.goto("chrome://extensions/");
  const developer = manager.locator("#devMode");
  await developer.waitFor({ timeout: 5000 });
  if (
    (await developer.getAttribute("aria-pressed")) !== "true" &&
    !(await developer.evaluate((el) => el.checked))
  )
    await developer.click();
  await manager.close();
  const loaded = await browserClient.send("Extensions.loadUnpacked", {
    path: dist,
  });
  console.log(
    (await browserClient.send("Extensions.getExtensions")).extensions
      .filter((e) => e.id === loaded.id)
      .map((e) => e.enabled),
  );
  const worker =
    context.serviceWorkers()[0] ??
    (await context.waitForEvent("serviceworker", { timeout: 10000 }));
  const id = new URL(worker.url()).hostname;
  const page = context.pages()[0];
  await page.goto(origin);

  const { targetInfos } = await browserClient.send("Target.getTargets", {
    filter: [{ type: "tab" }, { exclude: true }],
  });
  const targetInfo =
    targetInfos.find((t) => t.url.startsWith(origin)) ?? targetInfos[0];
  await browserClient.send("Extensions.triggerAction", {
    id,
    targetId: targetInfo.targetId,
  });
  const ui = await context.newPage();
  await ui.goto("chrome-extension://" + id + "/popup.html");
  await page.bringToFront();
  await ui.reload();
  const badge = () => ui.evaluate(() => chrome.action.getBadgeText({}));
  async function expectProjectCredit(footer) {
    await expect(footer).toBeVisible();
    await expect(footer).toContainText("Karan Odedra");
    await expect(footer).toContainText("Vishal Nakum");
  }
  async function selectLanguage(view, lang) {
    await view.locator(".language-picker select").selectOption(lang);
    await expect(view.locator("html")).toHaveAttribute("lang", lang);
    await expect(view.locator(".language-picker select")).toHaveValue(lang);
    await expectProjectCredit(view.locator(".project-credit"));
  }
  await expect(ui.getByText("Try it offline first")).toBeVisible();
  await selectLanguage(ui, "hi");
  await expect(ui.getByText("पहले ऑफ़लाइन आज़माएँ")).toBeVisible();
  await selectLanguage(ui, "gu");
  await expect(ui.getByText("પહેલાં ઑફલાઇન અજમાવો")).toBeVisible();
  await selectLanguage(ui, "en");
  const guideLink = ui.getByRole("link", { name: "Setup in pictures" });
  const [setupPage] = await Promise.all([
    context.waitForEvent("page"),
    guideLink.click(),
  ]);
  await setupPage.waitForLoadState("load");
  await expect(setupPage.locator("article img")).toHaveCount(4);
  assert.ok(
    await setupPage
      .locator("article img")
      .evaluateAll((images) =>
        images.every((img) => img.complete && img.naturalWidth > 0),
      ),
  );
  await setupPage.screenshot({
    fullPage: true,
    path: process.env.PSS_SETUP_PREVIEW ? "docs/setup-preview.png" : undefined,
  });
  await setupPage.setViewportSize({ width: 375, height: 760 });
  for (const lang of ["hi", "gu", "en"]) {
    await setupPage.locator('nav a[href="#' + lang + '"]').click();
    await expect(
      setupPage.locator('article span[lang="' + lang + '"]:visible'),
    ).toHaveCount(4);
    await expect(setupPage.locator("article span:visible")).toHaveCount(4);
    await expectProjectCredit(setupPage.locator('footer span[lang="' + lang + '"]:visible'));
    assert.ok(
      await setupPage.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    );
  }
  await setupPage.close();
  await ui.bringToFront();
  console.log(
    "Setup guide, 4 screenshot files, three languages and mobile layout passed",
  );
  await ui.getByText("Try a sample", { exact: true }).click();
  await expect(ui.locator(".playground")).toBeVisible();
  await ui.keyboard.press("Escape");
  if (process.env.PSS_SCREENSHOTS || process.env.PSS_GITHUB_CAPTURE)
    await ui.locator("main").screenshot({ path: "docs/guide.png" });
  await ui.getByRole("button", { name: "Next" }).click();
  await expect(ui.locator(".walk")).toContainText("Always-on site access is optional");
  await ui.getByRole("button", { name: "Next" }).click();
  await expect(ui.locator(".walk")).toContainText("review request coverage");
  await ui.getByText("Finish guide").click();
  const sandbox = ui.locator(".playground");
  const practice = async (name) =>
    sandbox.getByRole("button", { name, exact: true }).click();
  const savedBefore = await ui.evaluate(() => chrome.storage.local.get());
  const practiceRequests = [];
  const recordPractice = (request) => practiceRequests.push(request.url());
  ui.on("request", recordPractice);
  await ui.getByText("Playground", { exact: true }).click();
  if (process.env.PSS_STORE_CAPTURE) await sandbox.screenshot({path:"docs/setup/practice.png"});
  await practice("Add sample email");
  if (process.env.PSS_STORE_CAPTURE) await sandbox.screenshot({path:"docs/setup/sample.png"});
  await practice("Strict");
  await practice("Simulate an early request");
  await expect(sandbox.getByText("The page reports a stop")).toBeVisible();
  await practice("Monitor");
  await expect(sandbox.locator(".halted")).toHaveCount(0);
  await expect(sandbox).toContainText("The site tried to send the email");
  if (process.env.PSS_STORE_CAPTURE) await sandbox.screenshot({path:"docs/setup/result.png"});
  for (const [id, result] of [
    ["read", "No request was seen"],
    ["visit", "No match found"],
    ["submit", "Submit came first"],
    ["unknown", "Unverified"],
    ["match", "The page reports a stop"],
  ]) {
    await sandbox.locator("select").selectOption(id);
    await expect(sandbox.locator(".route")).toHaveCount(0);
    await practice("Strict");
    await practice("Add sample email");
    await practice(id === "submit" ? "Simulate Submit" : "Run example");
    await expect(sandbox).toContainText(result);
    await expect(sandbox.locator(".route")).toHaveCount(id === "read" ? 0 : 1);
    await expect(sandbox.locator(".halted")).toHaveCount(
      id === "match" ? 1 : 0,
    );
    await expect(sandbox.locator(".tracker-tag")).toHaveCount(
      ["visit", "match"].includes(id) ? 1 : 0,
    );
  }
  await practice("Warn");
  await practice("Cancel");
  await expect(sandbox.locator(".halted")).toHaveCount(1);
  await practice("Try again");
  await practice("Add sample email");
  await practice("Run example");
  await practice("Allow once");
  await expect(sandbox).toContainText("You allowed this attempt");
  await expect(sandbox.locator(".halted")).toHaveCount(0);
  await ui.keyboard.press("Escape");
  await expect(sandbox).toHaveCount(0);
  ui.off("request", recordPractice);
  assert.deepEqual(practiceRequests, []);
  assert.deepEqual(
    await ui.evaluate(() => chrome.storage.local.get()),
    savedBefore,
  );
  console.log(
    "Six playground scenarios, mode changes, cancel, allow, reset and no requests or storage changes passed",
  );
  await page.bringToFront();
  const learning = ui.locator(".learning");
  for (const [lang, button, title] of [
    ["hi", "सीखें", "फ़ील्ड पढ़ना"],
    ["gu", "શીખો", "ફીલ્ડ વાંચવું"],
    ["en", "Learn", "Reading a field"],
  ]) {
    await selectLanguage(ui, lang);
    await ui.getByRole("button", { name: button, exact: true }).click();
    await expect(learning.locator("h2")).toHaveText(title);
    await ui.keyboard.press("Escape");
    await expect(learning).toHaveCount(0);
  }
  assert.equal(await badge(), "");
  assert.equal(hits.length, 0);
  await ui.getByRole("button", { name: "Check tab status" }).click();
  await expect(ui.getByText("Not started", {exact:true})).toBeVisible();
  await expect(ui.locator(".network-health")).toHaveCount(0);
  // Exercise the actual toolbar constraints, including the pre-consent disclosure.
  const originalSize = ui.viewportSize();
  await ui.setViewportSize({width: 418, height: 600});
  await ui.evaluate(() => document.fonts.ready);
  assert.ok(await ui.evaluate(() => document.fonts.check("700 16px Manrope")));
  await expect(ui.locator(".brand")).toHaveCSS("font-family", /Manrope/);
  await expect(ui.locator(".activation .primary")).toHaveCSS("color", "rgb(8, 37, 30)");
  await expect(ui.locator(".activation .primary")).toBeInViewport({ratio: 1});
  await expect(ui.getByText("Close without activating")).toBeInViewport({ratio: 1});
  assert.ok(await ui.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await expect(ui.getByTestId("data-notice").first()).toBeVisible();
  await expect(ui.getByTestId("data-notice").first()).toBeInViewport({ratio:1});
  const decline = await context.newPage();
  await page.bringToFront();
  await decline.goto("chrome-extension://" + id + "/popup.html");
  const cancel = decline.getByRole("button", {name:"Close without activating"});
  await cancel.focus();
  await expect(cancel).toBeFocused();
  const dismissed = decline.waitForEvent("close", {timeout:5000});
  // Chrome may close the popup between keydown and Playwright's keyup.
  await cancel.press("Enter").catch(error => {
    if (!decline.isClosed()) throw error;
  });
  await dismissed;
  await ui.getByRole("button", { name: "Check tab status" }).click();
  await expect(ui.getByText("Not started", {exact:true})).toBeVisible();
  await expect(ui.getByText("Close without activating")).toBeVisible();
  if (process.env.PSS_STORE_CAPTURE) await ui.locator("main").screenshot({path:"docs/setup/activate.png"});
  await ui.getByText("Activate on this tab").click({ timeout: 4000 });
  await ui.getByText(/Checking requests/).waitFor({ timeout: 6000 });
  await ui.getByRole("button", { name: "Check tab status" }).click();
  await expect(ui.getByText("Monitoring Active", {exact:true})).toBeVisible();
  await expect(ui.locator(".network-health")).toContainText("Checking requests");
  await expect(ui.locator(".site-counts strong")).toHaveText(["0", "0", "0"]);
  await expect(ui.getByText("Open dashboard")).toBeInViewport({ratio:1});
  await ui.setViewportSize(originalSize);
  if (process.env.PSS_STORE_CAPTURE) await ui.locator("main").screenshot({path:"docs/setup/monitor.png"});
  console.log("Activated", hits.length);
  const boundary = await ui.evaluate(async () => {
    const [tab] = await chrome.tabs.query({active: true, lastFocusedWindow: true});
    const [probe] = await chrome.scripting.executeScript({
      target: {tabId: tab.id},
      world: "ISOLATED",
      func: async () => {
        let denied = false;
        try {
          await chrome.storage.local.get("pss_m1_state_v1");
        } catch {
          denied = true;
        }
        const history = await chrome.runtime.sendMessage({type: "PSS_HISTORY"});
        const prefs = await chrome.runtime.sendMessage({type: "PSS_PREFERENCES"});
        return { denied, refused: history === false, scoped: !("pss_m1_state_v1" in prefs) };
      },
    });
    return probe.result;
  });
  assert.deepEqual(boundary, {denied: true, refused: true, scoped: true});
  console.log("Isolated history access denied and scoped preferences available");
  const history = () =>
    ui.evaluate(() => chrome.runtime.sendMessage({ type: "PSS_HISTORY" }));
  const waitForCount = (n) =>
    expect.poll(async () => (await history()).networkEvents.length).toBe(n);
  const email = "browser-canary@example.invalid";
  const phone = "+91 90000 00000";
  const password = "PasswordCanary_001";
  const field = page.locator("[type=email]");
  await page.locator("[type=password]").fill(password);
  await page.evaluate(async () => {
    const otp = document.createElement("input");
    otp.type = "tel";
    otp.autocomplete = "one-time-code";
    otp.id = "otp";
    document.body.append(otp);
    await fetch("/idle?marker=before-edit");
  });
  await page.locator("#otp").fill("9000000000");
  await page.locator("#otp").blur();
  await page.locator("#otp").evaluate(e => e.remove());
  await page.waitForTimeout(650);
  assert.equal((await history()).events.length, 0);
  await waitForCount(0);
  const diagnostics = ui.getByLabel("Include unmatched requests for this site this session");
  await ui.getByText("Settings and history", {exact:true}).click();
  await expect(diagnostics).not.toBeChecked();
  await diagnostics.click();
  await expect(diagnostics).toBeChecked();
  await ui.getByText("Settings and history", {exact:true}).click();
  console.log("No password, OTP or unmatched records by default. Diagnostics opted in.");
  const reads = async () =>
    (await history()).events.filter((e) => e.eventType === "script_read");
  await page.evaluate(() =>
    document
      .querySelector("[type=email]")
      .dispatchEvent(new Event("pss:read", { composed: true })),
  );
  await field.fill(email);
  await page.waitForTimeout(300);
  assert.equal((await reads()).length, 0);
  await page.evaluate(() => {
    const el = document.querySelector("[type=email]");
    void el.value;
    void el.value;
  });
  await expect.poll(async () => (await reads()).length).toBe(1);
  assert.equal((await reads())[0].sensitivityHint, "email");
  assert.equal((await history()).networkEvents.length, 0);
  assert.equal(await badge(), "");
  console.log("Script read without request passed");
  await page.waitForTimeout(250);
  await page.evaluate(() => {
    window.dispatchEvent(
      new CustomEvent("pss:attempt", {
        detail: JSON.stringify({
          eventId: "fake_page",
          requestApi: "fetch",
          method: "POST",
          destinationOrigin: window.location.origin,
          payloadType: "text",
          bodyByteLength: 1,
          inspectionStatus: "inspected_metadata",
          timestamp: 1,
          sequence: 1,
          evidence: {
            category: "email",
            timing: "before",
            action: "cancelled",
          },
        }),
      }),
    );
  });
  await page.waitForTimeout(150);
  await waitForCount(0);
  const send = (path) =>
    page.evaluate(async (p) => {
      try {
        return await (
          await fetch(p, {
            method: "POST",
            body: JSON.stringify({
              nested: [document.querySelector("[type=email]").value],
            }),
          })
        ).text();
      } catch (e) {
        return e.name;
      }
    }, path);
  const alertClient = await context.newCDPSession(page);
  async function clickAlert(name) {
    const { nodes } = await alertClient.send("Accessibility.getFullAXTree");
    const button = nodes.find(
      (n) => n.role.value === "button" && n.name?.value === name,
    );
    assert.ok(button);
    const { model } = await alertClient.send("DOM.getBoxModel", {
      backendNodeId: button.backendDOMNodeId,
    });
    const [x, y, , , x2, y2] = model.border;
    await page.mouse.click((x + x2) / 2, (y + y2) / 2);
  }
  async function alertText() {
    const { nodes } = await alertClient.send("Accessibility.getFullAXTree");
    const alert = nodes.find(
      (n) => n.name?.value === "Pre-Submit Sniffer privacy alert",
    );
    if (!alert) return "";
    const children = new Set([alert.nodeId]);
    for (const node of nodes)
      if (children.has(node.nodeId))
        for (const id of node.childIds ?? []) children.add(id);
    return nodes
      .filter((n) => children.has(n.nodeId) && n.role.value === "StaticText")
      .map((n) => n.name.value)
      .join(" ");
  }
  assert.equal(await alertText(), "");
  const start = Date.now();
  assert.equal(await send("/early?secret=" + password), "ok");
  await waitForCount(1);
  await expect.poll(alertText).toContain("Page reported an email field match");
  console.log("Alert visible within", Date.now() - start, "ms");
  const message = await alertText();
  assert.ok(
    message.includes(origin) &&
      !message.includes(email) &&
      !message.includes(password) &&
      !message.includes("/early"),
  );
  assert.ok(await field.evaluate((el) => document.activeElement === el));
  if (process.env.PSS_SCREENSHOTS)
    await page.screenshot({
      path: "docs/alert.png",
      clip: { x: 885, y: 435, width: 395, height: 285 },
    });
  await clickAlert("View details");
  await expect.poll(alertText).toContain("Request method: fetch POST");
  assert.ok(!(await alertText()).includes(password));
  await clickAlert("Hide details");
  await expect.poll(badge).toBe("1");
  const first = (await history()).networkEvents[0];
  console.log(
    "First fetch to worker (ms)",
    first.timestamp - start,
    first.evidence.category,
  );
  assert.equal(first.evidence.category, "email");
  assert.equal(first.evidence.timing, "before");
  assert.equal(first.destinationOrigin, origin);
  await page.evaluate(() => {
    const tel = document.querySelector("[type=tel]");
    tel.onblur = () => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", "/blur");
      xhr.send(new URLSearchParams({ tel: tel.value }));
    };
  });
  await page.locator("[type=tel]").fill(phone);
  await field.focus();
  await waitForCount(2);
  await expect.poll(alertText).toContain("phone number");
  assert.equal((await history()).networkEvents[1].evidence.category, "phone");
  assert.equal(
    await page.evaluate((v) => {
      const fd = new FormData();
      fd.set("key", v);
      return navigator.sendBeacon("/beacon", fd);
    }, email),
    true,
  );
  await waitForCount(3);
  await page.evaluate(
    (v) =>
      new Promise((r) => {
        const w = new WebSocket(window.location.origin.replace("http", "ws"));
        w.onopen = () => {
          w.send(v);
          r();
        };
      }),
    email,
  );
  await waitForCount(4);
  await expect.poll(alertText).toContain("Latest of 4 matches");
  await ui.getByText("Settings and history", {exact:true}).click();
  const alerts = ui.getByLabel("Show privacy alerts");
  await alerts.uncheck();
  await expect.poll(alertText).toBe("");
  await alerts.check();
  await ui.getByText("Settings and history", {exact:true}).click();
  const initial = (await history()).networkEvents;
  assert.deepEqual(initial.map(e => e.evidence.sources), [
    [["body"]], [["body"]], [["body"]], [["message"]],
  ]);
  assert.deepEqual(
    initial.map((e) => e.requestApi),
    ["fetch", "xhr", "sendBeacon", "websocket"],
  );
  assert.deepEqual(
    initial.map((e) => e.evidence.category),
    ["email", "phone", "email", "email"],
  );
  await expect.poll(() => hits.length).toBe(4);
  console.log("Four API matches and receipts verified");
  await page.evaluate(async (v) => {
    for (const body of [
      "prefix-" + v,
      new Blob([v]),
      new Uint8Array([1, 2]),
      "unrelated",
    ]) {
      await fetch("/other", { method: "POST", body });
    }
    const req = new Request("/stream", { method: "POST", body: v });
    await fetch(req);
    let calls = 0;
    await fetch("/getter", {
      method: "POST",
      get body() {
        calls++;
        return v;
      },
    });
    if (calls !== 1) throw Error("getter invoked twice");
  }, email);
  await waitForCount(10);
  assert.equal(await alertText(), "");

  const other = (await history()).networkEvents.slice(4);
  assert.ok(other.every((e) => e.evidence.category === "none"));
  assert.equal(
    other.filter((e) => e.evidence.action === "unverified").length,
    4,
  );
  const policy = async (mode) => {
    await ui.locator(".site-panel select").selectOption(mode);
    await page.waitForFunction(
      (m) =>
        !window.dispatchEvent(
          new CustomEvent("pss:live", { cancelable: true, detail: m }),
        ),
      mode,
    );
    await page.waitForTimeout(100);
  };
  await policy("strict");
  await field.fill(email);
  assert.equal(await send("/strict"), "AbortError");
  await waitForCount(11);
  await expect
    .poll(alertText)
    .toContain("The page says this request was stopped");
  assert.equal(
    (await history()).networkEvents.at(-1).evidence.action,
    "cancelled",
  );
  await selectLanguage(ui, "hi");
  await expect
    .poll(async () =>
      (await alertClient.send("Accessibility.getFullAXTree")).nodes.some(
        (n) => n.name?.value === "पेज ने ईमेल फ़ील्ड से मिलान की सूचना दी",
      ),
    )
    .toBe(true);
  await policy("warn");
  let promptText = "";
  page.once("dialog", async (d) => {
    promptText = d.message();
    await d.dismiss();
  });
  assert.equal(await send("/warn-cancel"), "AbortError");
  assert.ok(promptText.includes("fetch · POST") && promptText.includes(origin));
  assert.ok(!promptText.includes(email) && !promptText.includes("/warn-cancel"));
  assert.ok(promptText.includes("फिर कोशिश"));
  assert.ok(
    promptText.includes("अनुमति") || promptText.includes("अनुरोध भेजने दें"),
  );
  await selectLanguage(ui, "gu");
  await expect
    .poll(async () =>
      (await alertClient.send("Accessibility.getFullAXTree")).nodes.some(
        (n) => n.name?.value === "પેજે ઈમેલ ફીલ્ડ સાથે મેળની જાણ કરી",
      ),
    )
    .toBe(true);
  page.once("dialog", async (d) => {
    promptText = d.message();
    await d.accept();
  });
  assert.equal(await send("/warn-allow"), "ok");
  assert.ok(promptText.includes("વિનંતી મોકલવા દેવી"));
  assert.ok(promptText.includes("માત્ર એક વાર") && !promptText.includes("/warn-allow"));
  await selectLanguage(ui, "en");
  await waitForCount(13);
  await expect.poll(alertText).toContain("let this request continue");
  await clickAlert("Dismiss");
  await expect.poll(alertText).toBe("");
  console.log(
    "Alert privacy, focus, grouping, mute, cancellation and allowance passed",
  );
  assert.ok(
    hits.includes("/warn-allow") &&
      !hits.includes("/strict") &&
      !hits.includes("/warn-cancel"),
  );
  console.log(
    "Strict and warn cancellations verified at server, allowed call received",
  );
  await policy("strict");
  await page.evaluate(() => {
    document.querySelector("form").onsubmit = (e) => {
      e.preventDefault();
    };
  });
  await page.locator("button").click();
  assert.equal(await send("/submitted"), "ok");
  await waitForCount(14);
  await expect(ui.locator(".mini .priority-label")).toBeVisible();
  assert.equal(await alertText(), "");
  assert.equal(
    (await history()).networkEvents.at(-1).evidence.timing,
    "submit_seen",
  );
  const dashboard = await context.newPage();
  const direct = await ui
    .getByText("Website privacy report")
    .getAttribute("href");
  await dashboard.goto("chrome-extension://" + id + "/" + direct);
  await expect(dashboard.getByLabel("Website", { exact: true })).toHaveValue(
    origin,
  );
  await expect(dashboard.locator(".report-stats strong").nth(1)).toHaveText(
    "14",
  );
  const link = await ui.getByText("Open dashboard").getAttribute("href");
  assert.ok(link.includes("#tab="));
  await dashboard.goto("chrome-extension://" + id + "/" + link);
  await expect(dashboard.getByLabel("Website", { exact: true })).toHaveValue(
    origin,
  );
  await expect(dashboard.locator(".route")).toContainText(new URL(origin).host);
  for (const [lang, heading, weekly, report] of [
    ["hi", "मेरा डेटा कहाँ जा रहा है?", "साप्ताहिक सारांश", "वेबसाइट रिपोर्ट"],
    ["gu", "મારો ડેટા ક્યાં જાય છે?", "સાપ્તાહિક સારાંશ", "વેબસાઇટ અહેવાલ"],
  ]) {
    await selectLanguage(dashboard, lang);
    await expect(ui.locator("html")).toHaveAttribute("lang", lang);
    await dashboard.reload();
    await expect(dashboard.locator("h1")).toHaveText(heading);
    await expect(dashboard.locator(".route")).toContainText(
      new URL(origin).host,
    );
    await dashboard.getByText(weekly, { exact: true }).click();
    await expect(dashboard.locator(".week-day")).toHaveCount(7);
    await dashboard.getByText(report, { exact: true }).click();
    await expect(dashboard.locator(".report-stats strong").nth(1)).toHaveText(
      "14",
    );
    await dashboard.goto("chrome-extension://" + id + "/" + link);
    await expect(dashboard.locator("h1")).toHaveText(heading);
    if (process.env.PSS_LANG_CAPTURE) {
      await dashboard.screenshot({ path: "docs/dashboard-" + lang + ".png" });
      await ui
        .locator("main")
        .screenshot({ path: "docs/popup-" + lang + ".png" });
    }
    await dashboard.setViewportSize({ width: 375, height: 800 });
    assert.ok(
      await dashboard.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    );
    await dashboard.setViewportSize({ width: 1280, height: 900 });
  }
  await selectLanguage(dashboard, "en");
  await expect(ui.getByText("Open dashboard")).toBeVisible();
  console.log(
    "Hindi, Gujarati and English UI, alerts, prompts, persistence and sync passed",
  );
  await expect(dashboard.locator(".walk")).toHaveCount(0);
  await expect(dashboard.locator(".protocol")).toHaveCount(0);
  await dashboard.getByRole("button", { name: "Advanced" }).click();
  await expect(dashboard.locator(".protocol").first()).toBeVisible();
  await expect(dashboard.getByRole("button", { name: "Dark mode" })).toHaveAttribute("aria-pressed", "true");
  await dashboard.getByRole("button", { name: "Larger text" }).click();
  await expect(ui.locator("html")).toHaveClass(/night/);
  await expect(ui.locator("html")).toHaveClass(/large/);
  await dashboard.reload();
  await expect(
    dashboard.getByRole("button", { name: "Advanced" }),
  ).toHaveAttribute("aria-pressed", "true");
  await dashboard.emulateMedia({ reducedMotion: "reduce" });
  await expect(dashboard.locator(".connector")).toHaveCount(1);
  assert.equal(
    await dashboard
      .locator(".connector")
      .evaluate((el) => window.getComputedStyle(el, "::after").animationName),
    "none",
  );
  assert.equal(await dashboard.locator(".highlight").evaluate(el =>
    window.getComputedStyle(el, "::after").animationName), "none");
  if (process.env.PSS_SCREENSHOTS) {
    await dashboard.getByRole("button", { name: /^Matches / }).click();
    await dashboard.locator(".activity-row summary").first().click();
    await dashboard.screenshot({ path: "docs/dark.png" });
    await dashboard.getByText("Playground").click();
    await dashboard.getByText("Add sample email").click();
    await dashboard.getByText("Simulate an early request").click();
    await dashboard.screenshot({ path: "docs/try-demo.png" });
    await dashboard.getByRole("button", { name: "Close", exact: true }).click();
  }
  await dashboard.setViewportSize({ width: 375, height: 760 });
  assert.ok(
    await dashboard.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  );
  await dashboard.getByText("Playground", { exact: true }).click();
  const lab = dashboard.locator(".playground");
  await lab.locator("select").selectOption("match");
  await lab.getByText("Add sample email").click();
  await lab.getByText("Run example").click();
  await lab.getByRole("button", { name: "Warn", exact: true }).click();
  await expect(lab).toContainText("Google Analytics");
  assert.ok(await lab.evaluate((el) => el.scrollWidth <= el.clientWidth));
  const addresses = lab.locator(".place b");
  for (const address of await addresses.all()) {
    assert.ok(await address.evaluate((el) => el.getClientRects().length === 1));
  }
  if (process.env.PSS_PLAY_CAPTURE) {
    await dashboard.setViewportSize({ width: 1100, height: 1100 });
    await lab.screenshot({ path: "docs/playground.png" });
    await dashboard.setViewportSize({ width: 375, height: 760 });
  }
  await lab.getByText("Close", { exact: true }).click();
  const lesson = dashboard.locator(".learning");
  const beforeLearning = await history();
  await dashboard.getByRole("button", { name: "Learn", exact: true }).click();
  const learnClick = async (name) =>
    lesson.getByRole("button", { name, exact: true }).click();
  for (const [i, choice] of [1, 0, 0, 1].entries()) {
    await expect(lesson.locator("fieldset")).toHaveCount(0);
    await learnClick("Reveal the clue");
    const answers = lesson.locator("fieldset button");
    if (i === 0) {
      await answers.first().click();
      await expect(lesson.getByRole("status")).toContainText("Look again");
      await expect(lesson.getByText("Next", { exact: true })).toHaveCount(0);
      assert.ok(
        await lesson.evaluate((el) => el.scrollWidth <= el.clientWidth),
      );
      await dashboard.setViewportSize({ width: 1280, height: 800 });
    }
    await answers.nth(choice).click();
    await expect(lesson.getByRole("status")).toContainText("Correct");
    if (i === 1 && process.env.PSS_LEARN_CAPTURE)
      await lesson.screenshot({ path: "docs/learning.png" });
    await learnClick(i === 3 ? "See results" : "Next");
  }
  await expect(lesson.locator(".mock")).toContainText("3 / 4");
  await expect(lesson.locator(".mock")).toContainText("Reading a field");
  await learnClick("Practice again");
  await expect(lesson.getByText("Reveal the clue")).toBeVisible();
  await learnClick("Close");
  const afterLearning = await history();
  assert.deepEqual(afterLearning.events, beforeLearning.events);
  assert.deepEqual(afterLearning.networkEvents, beforeLearning.networkEvents);
  console.log(
    "Privacy lessons, retries, scoring, translations, mobile and unchanged history passed",
  );
  await dashboard.setViewportSize({ width: 1280, height: 800 });
  await dashboard.getByRole("button", { name: "Simple" }).click();
  await dashboard.getByRole("button", { name: "Dark mode" }).click();
  await dashboard.getByRole("button", { name: "Larger text" }).click();
  await expect(ui.locator("html")).not.toHaveClass(/night/);
  await dashboard.reload();
  await expect(dashboard.getByRole("button", { name: "Dark mode" })).toHaveAttribute("aria-pressed", "false");
  await dashboard.getByRole("button", { name: "Dark mode" }).click();
  await expect(ui.locator("html")).toHaveClass(/night/);
  await expect.poll(badge).toBe("7");
  console.log(
    "Guide, offline demo, badge, appearance, report view and reduced motion passed",
  );
  await dashboard.getByLabel("Website").selectOption("");
  await dashboard.getByLabel("Website").selectOption(origin);
  const rule = dashboard.getByLabel("Rule for " + origin);
  await rule.selectOption("allow");
  await page.waitForFunction(
    (d) =>
      !window.dispatchEvent(
        new CustomEvent("pss:allow", { cancelable: true, detail: d }),
      ),
    origin,
  );
  await dashboard.getByLabel("Show privacy alerts").uncheck();
  await expect(alerts).not.toBeChecked();
  await field.fill("second@example.invalid");
  assert.equal(await send("/override"), "ok");
  await waitForCount(15);
  assert.equal(
    (await history()).networkEvents.at(-1).evidence.action,
    "allowed",
  );
  assert.equal(await alertText(), "");
  await dashboard.getByLabel("Show privacy alerts").check();
  await rule.selectOption("default");
  await dashboard.close();
  await page.bringToFront();
  await page.evaluate(async (url) => {
    const iframe = document.createElement("iframe");
    iframe.src = url;
    const loaded = new Promise((r) => (iframe.onload = r));
    document.body.append(iframe);
    await loaded;
    const card = document.createElement("input");
    card.autocomplete = "cc-number";
    card.id = "card";
    document.querySelector("form").append(card);
  }, payment);
  const frame = page.frames().find((f) => f.url().startsWith(payment));
  await frame.locator("[type=email]").fill(email);
  await frame.evaluate(() =>
    fetch("/frame", { method: "POST", body: "frame" }).then((r) => r.text()),
  );
  await page.locator("#card").fill("4111111111111111");
  await page.evaluate(() => {
    void document.querySelector("#card").value;
  });
  await expect
    .poll(async () =>
      (await reads()).some((e) => e.sensitivityHint === "card_like"),
    )
    .toBe(true);
  assert.ok((await reads()).some((e) => e.sensitivityHint === "tel"));
  assert.ok(!(await reads()).some((e) => e.fieldType === "password"));
  await page.locator("button").click();
  await page.evaluate(
    (url) =>
      fetch(url + "/payment", {
        mode: "no-cors",
        method: "POST",
        body: document.querySelector("#card").value,
      }).then(() => true),
    payment,
  );
  await waitForCount(16);
  const paid = (await history()).networkEvents.at(-1);
  assert.equal(paid.destinationOrigin, payment);
  assert.equal(paid.evidence.category, "none");
  assert.ok(hits.includes("/payment") && hits.includes("/frame"));
  console.log(
    "Allow override, cross-origin iframe exclusion and payment after submit passed",
  );
  await page.evaluate(() => {
    const previous = window.fetch;
    window.fetch = (...args) => previous(...args);
    Object.defineProperty(navigator, "sendBeacon", {
      configurable: true, value: () => false,
    });
  });
  await ui.getByText(/Some request checks stopped/).waitFor({ timeout: 6000 });
  await ui.locator(".network-health").getByText("fetch, sendBeacon").waitFor({ timeout: 6000 });
  assert.equal(await page.evaluate(() => navigator.sendBeacon("/unused")), false);
  await page.evaluate(() => fetch("/tamper", { method: "POST", body: "metadata" }));
  await waitForCount(17);
  assert.ok(
    (await history()).networkEvents
      .at(-1)
      .coverageFlags.includes("wrapper_tampered"),
  );
  await page.evaluate(() => {
    const el = document.createElement("div");
    document.body.append(el);
    el.attachShadow({ mode: "open" }).innerHTML = "<input type=email>";
  });
  await page.locator("div input").fill(email);
  await expect
    .poll(async () => (await history()).events.some((e) => e.inShadowDom))
    .toBe(true);
  await page.evaluate(() => {
    const el = document.createElement("section");
    document.body.append(el);
    const hidden = document.createElement("input");
    hidden.type = "email";
    el.attachShadow({ mode: "closed" }).append(hidden);
    hidden.focus();
    hidden.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  });
  await page.waitForTimeout(250);
  const beforePause = await history();
  assert.equal(
    beforePause.events.filter((e) => e.inShadowDom && e.eventType === "input")
      .length,
    1,
  );
  assert.equal(
    beforePause.networkEvents.filter((e) => e.evidence.category !== "none")
      .length,
    8,
  );
  assert.equal(
    beforePause.networkEvents.filter((e) => e.evidence.action === "unverified")
      .length,
    5,
  );
  assert.ok(
    beforePause.networkEvents.every(
      (e) => e.frameId === 0 && e.pageOrigin === origin,
    ),
  );
  const disk = await worker.evaluate(async () => JSON.stringify(await chrome.storage.local.get()));
  assert.ok(!disk.includes(origin) && !disk.includes(payment) && !disk.includes("pss_m1_state_v1"));
  const stored = await worker.evaluate(async () =>
    JSON.stringify([
      await chrome.storage.local.get(),
      await chrome.storage.session.get(),
    ]),
  );
  for (const canary of [
    password,
    phone,
    email,
    "4111111111111111",
    "second@example.invalid",
    btoa(email),
    "secret=",
    "/early",
  ])
    assert.ok(!stored.includes(canary));
  console.log(
    "Storage canary scan, submit, dynamic shadow and tamper checks passed",
  );
  const beforeStop = await ui.evaluate(() =>
    chrome.runtime.sendMessage({ type: "GET_EXTENSION_STATUS" }),
  );
  const targets = await browserClient.send("Target.getTargets");
  const extensionWorker = targets.targetInfos.find(
    (t) => t.type === "service_worker" && t.url === worker.url(),
  );
  assert.ok(extensionWorker);
  await browserClient.send("Target.closeTarget", {
    targetId: extensionWorker.targetId,
  });
  await page.waitForTimeout(500);
  await waitForCount(17);
  const afterStop = await ui.evaluate(() =>
    chrome.runtime.sendMessage({ type: "GET_EXTENSION_STATUS" }),
  );
  assert.ok(
    afterStop.serviceWorkerStartedAt > beforeStop.serviceWorkerStartedAt,
  );

  if (process.env.PSS_SCREENSHOTS)
    await ui.locator("main").screenshot({ path: "docs/popup.png" });
  await expect(ui.getByText("Open dashboard")).toBeVisible();
  await ui.getByText("Settings and history", {exact:true}).click();
  assert.ok(
    Number(await ui.getByTestId("origin-event-count").innerText()) >= 17,
  );
  await ui.getByText("Pause this site").click();
  await ui.getByText("Resume this site").waitFor({ timeout: 5000 });
  await expect.poll(alertText).toBe("");
  // Pausing must leave the page-owned override untouched. Remove the fixture
  // before testing delivery through the browser's native method.
  assert.equal(await page.evaluate(() => navigator.sendBeacon("/unused")), false);
  await page.evaluate(() => {
    Reflect.deleteProperty(navigator, "sendBeacon");
    navigator.sendBeacon("/paused", "unrelated");
  });
  await expect.poll(() => hits.includes("/paused")).toBe(true);
  await page.waitForTimeout(250);
  await waitForCount(17);
  await ui.goto("chrome-extension://" + id + "/dashboard.html");
  await ui.getByText("Live activity").waitFor({ timeout: 5000 });
  await ui.getByRole("button", { name: /^Script reads / }).click();
  await expect(ui.locator(".activity-row")).toHaveCount((await reads()).length);
  await expect(ui.locator(".activity-row .priority-label")).toHaveCount(0);
  await ui.locator(".activity-row summary").first().click();
  await expect(ui.locator("details[open] .why")).toContainText(
    "cannot identify the exact script",
  );
  await expect(ui.locator(".feed")).not.toContainText(email);
  if (process.env.PSS_READ_CAPTURE)
    await ui.locator(".feed").screenshot({ path: "docs/script-reads.png" });
  await ui.getByRole("button", { name: /^All / }).click();
  const risk = ui.locator(".risk-overview");
  await expect(risk.locator("strong")).toHaveText(["1", "7", "5", "4"]);
  if (process.env.PSS_SCREENSHOTS)
    await risk.screenshot({ path: "docs/risk.png" });
  for (const [index, count] of [1, 7, 5, 4].entries()) {
    await risk.locator("button").nth(index).click();
    await expect(ui.locator(".activity-row")).toHaveCount(count);
    if (index === 0) {
      await ui.locator(".activity-row summary").click();
      await expect(ui.locator(".why .risk-note")).toContainText(
        "different address",
      );
      await expect(ui.locator(".why .risk-note")).not.toContainText(email);
      await ui.locator(".activity-row summary").click();
    }
  }
  await ui.getByText(/Clear priority/).click();
  await expect(ui.locator(".clear-filter")).toHaveCount(0);
  console.log("Privacy risk counts, reasons and filters passed");
  await ui.getByRole("button", { name: /^Matches / }).click();
  await expect(ui.locator(".activity-row")).toHaveCount(8);
  await ui.getByRole("button", { name: /^Reported stops / }).click();
  await expect(ui.locator(".activity-row")).toHaveCount(2);
  await ui.getByRole("button", { name: /^All / }).click();
  await ui.locator(".places button").first().click();
  await expect(ui.locator(".clear-filter")).toBeVisible();
  await ui.getByRole("button", { name: /^All / }).click();
  await ui.getByText("Checks by API").click();
  await expect(ui.locator("details[open]")).toContainText("sendBeacon");
  await ui.getByText("Checks by API").click();
  await ui.getByRole("button", { name: /^Matches / }).click();
  await ui.locator(".activity-row summary").first().click();
  await expect(ui.locator("details[open] .why")).toBeVisible();
  if (process.env.PSS_STORE_CAPTURE) {
    const old = ui.viewportSize();
    await ui.setViewportSize({width:1280,height:800});
    await ui.locator(".activity-row[open] .investigation").first().evaluate(el => el.scrollIntoView({block:"start"}));
    await ui.locator(".activity-row[open] .investigation").first().screenshot({path:"docs/setup/match.png"});
    await ui.setViewportSize(old);
  }
  await ui.locator(".activity-row summary").first().click();
  if (process.env.PSS_SCREENSHOTS) {
    await ui.screenshot({ path: "docs/dashboard.png", fullPage: true });
  }
  await ui.getByRole("button", { name: /^All / }).click();
  await ui.getByRole("button", { name: "Weekly summary", exact: true }).click();
  const weekly = ui.locator(".weekly");
  await expect(weekly.locator(".week-day")).toHaveCount(7);
  await expect(weekly.locator(".week-metrics strong")).toHaveText([
    "17",
    "8",
    "2",
    String((await reads()).length),
  ]);
  await expect(weekly).toContainText("History lasts 24 hours");
  await expect(weekly).not.toContainText(email);
  await expect(weekly).not.toContainText(password);
  await weekly.getByText("Keep 7 days").click();
  await expect.poll(async () => (await history()).retentionMs).toBe(604800000);
  await expect(ui.getByLabel("Keep history")).toHaveValue("168");
  await weekly.getByRole("button", { name: /Request attempts/ }).click();
  // A run can cross local midnight. Check each calendar bucket as well as the fixed totals above.
  const snapshot = await history();
  const today = new Date();
  const expectedDays = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() + index - 6);
    const sameDay = e => new Date(e.timestamp).toDateString() === date.toDateString();
    const attempts = snapshot.networkEvents.filter(sameDay).length;
    return attempts || snapshot.events.some(sameDay) ? String(attempts) : "No records";
  });
  await expect(weekly.locator(".week-day b")).toHaveText(expectedDays);
  await expect(weekly.locator(".week-ranks")).toContainText(payment);
  if (process.env.PSS_STORE_CAPTURE === "1") {
    const size = ui.viewportSize();
    await ui.setViewportSize({ width: 1280, height: 800 });
    await ui.evaluate(() => window.scrollTo(0, 0));
    await ui.screenshot({ path: "docs/store/dashboard.png", animations: "disabled" });
    await ui.setViewportSize(size);
  }
  if (process.env.PSS_WEEK_CAPTURE)
    await weekly.screenshot({ path: "docs/weekly.png" });
  await ui.setViewportSize({ width: 375, height: 800 });
  assert.ok(
    await ui.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  );
  await ui.setViewportSize({ width: 1280, height: 900 });
  await ui.getByRole("button", { name: "Hide summary" }).click();
  await ui.getByLabel("Keep history").selectOption("1");
  await expect.poll(async () => (await history()).retentionMs).toBe(3600000);
  await ui.getByRole("button", { name: "Save report" }).click();
  await expect(ui.getByLabel(/Daily totals only/)).toBeChecked();
  await ui.getByLabel(/Daily totals only/).uncheck();
  await ui.getByLabel("Include individual events in JSON").check();
  // Start listening only once export options are ready. Background tabs may
  // throttle rendering while the report dialog is being configured.
  async function downloadJson() {
    const [file] = await Promise.all([
      ui.waitForEvent("download", { timeout: 15000 }),
      ui.getByText("Download JSON").click({ timeout: 10000 }),
    ]);
    return file.createReadStream();
  }
  const stream = await downloadJson();
  await ui.getByRole("button", { name: "Close", exact: true }).click();
  let text = "";
  for await (const chunk of stream) text += chunk.toString();
  assert.ok(
    !text.includes(email) &&
      !text.includes(password) &&
      JSON.parse(text).events.length >= 15,
  );
  await ui.getByRole("button", { name: "Data flow map" }).click();
  const map = ui.locator(".flow-map");
  await expect(map.locator(".flow-start")).toContainText("8 attempts");
  await expect(map.locator("summary")).toHaveCount(2);
  await expect(map.locator("summary").first()).toContainText(
    "Reported stopped (2)",
  );
  await expect(map).not.toContainText(payment);
  if (process.env.PSS_STORE_CAPTURE) {
    const old = ui.viewportSize();
    await ui.setViewportSize({width:1280,height:800});
    await map.evaluate(el => el.scrollIntoView({block:"center"}));
    await ui.screenshot({path:"docs/store/flow.png",animations:"disabled"});
    await ui.setViewportSize(old);
  }
  if (process.env.PSS_SCREENSHOTS)
    await map.screenshot({ path: "docs/data-flow.png" });
  await map.locator("summary").first().click();
  await expect(map.locator("details[open] .priority-review")).toHaveCount(7);
  await expect(map.locator("details[open] .flow-events > div")).toHaveCount(7);
  await map.getByText("All attempts", { exact: true }).click();
  await expect(map.locator(".flow-start")).toContainText("17 attempts");
  await expect(map).toContainText(payment);
  for (const value of [
    email,
    phone,
    password,
    "4111111111111111",
    "second@example.invalid",
  ])
    await expect(map).not.toContainText(value);
  await ui.setViewportSize({ width: 375, height: 800 });
  assert.ok(
    await ui.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  );
  await ui.setViewportSize({ width: 1280, height: 900 });
  await ui.getByText("Hide map").click();
  console.log("Flow map routing, outcomes, details, privacy and mobile passed");
  ui.once("dialog", (d) => d.accept());
  await ui.getByText("Website reports", { exact: true }).click();
  await expect(ui.locator("button.report-row")).toHaveCount(1);
  await ui.getByText("View report").click();
  await expect(ui.locator(".report .risk-grid strong")).toHaveText([
    "1",
    "7",
    "5",
    "4",
  ]);
  await expect(ui.locator(".report-stats strong").nth(1)).toHaveText("17");
  await expect(ui.locator(".report .comparison tbody").first().locator("tr").first().locator("td"))
    .toHaveText(["0", "17"]);
  await expect(ui.locator(".report-stats strong").nth(2)).toHaveText("8");
  await expect(ui.locator(".report")).toContainText("Reported stopped (2)");
  for (const secret of [
    email,
    phone,
    password,
    "4111111111111111",
    "second@example.invalid",
    payment,
  ])
    assert.ok(!(await ui.locator(".report").innerText()).includes(secret));
  if (process.env.PSS_SCREENSHOTS)
    await ui.screenshot({ path: "docs/site-report.png", fullPage: true });
  await ui.emulateMedia({ media: "print" });
  await expect(ui.locator(".tools:visible")).toHaveCount(0);
  await expect(
    ui.getByText(origin, { exact: true }).filter({ visible: true }).first(),
  ).toBeVisible();
  assert.ok((await ui.pdf({ format: "A4" })).length > 1000);
  await ui.emulateMedia({ media: "screen" });
  await ui.setViewportSize({ width: 375, height: 800 });
  assert.ok(
    await ui.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  );
  await ui.getByRole("button", { name: "View activity" }).last().click();
  await expect(ui.getByLabel("Website", { exact: true })).toHaveValue(origin);
  await ui.getByLabel("Website", { exact: true }).selectOption("");
  console.log("Site report, direct link, print, mobile and activity passed");
  // Test display and filtering using synthetic origins only in this disposable profile.
  // No connection to a listed service is made.
  await ui.setViewportSize({ width: 1280, height: 900 });
  await ui.getByRole("button", { name: /^Known trackers / }).click();
  await expect(ui.locator(".tracker-summary")).toContainText(
    "No saved destination",
  );
  await ui.evaluate(async () => {
    const key = "pss_m1_state_v1";
    const data = (await chrome.storage.session.get(key))[key];
    const sample = data.networkEvents.find(
      (e) => e.requestApi === "fetch" && e.evidence?.category === "email",
    );
    if (!sample) throw Error("Missing test attempt");
    const targets = [
      "www.google-analytics.com",
      "region1.google-analytics.com",
      "googleads.g.doubleclick.net",
      "d.clarity.ms",
      "google-analytics.com.example.invalid",
      "api.mixpanel.com",
    ];
    const records = targets.map((host, i) => ({
      ...sample,
      eventId: "tracker_test_" + String(i),
      pageOrigin: i === 5 ? "https://other.invalid" : "https://shop.example",
      destinationOrigin: "https://" + host,
      timestamp: Date.now() - i,
      sequence: 100 + i,
      evidence:
        i === 1 || i === 3
          ? { category: "none", timing: "unknown", action: "observed" }
          : { category: "email", timing: "before", action: "observed" },
    }));
    await chrome.storage.session.set({
      [key]: { ...data, networkEvents: [...data.networkEvents, ...records] },
    });
  });
  await expect(ui.locator(".tracker-service")).toHaveCount(4);
  await ui
    .getByLabel("Website", { exact: true })
    .selectOption("https://shop.example");
  await ui.getByRole("button", { name: /^Known trackers / }).click();
  await expect(ui.locator(".tracker-service")).toHaveCount(3);
  await ui.getByText("Weekly summary", { exact: true }).click();
  await expect(weekly.locator(".tracker-tag")).toHaveCount(4);
  await ui.getByText("Hide summary", { exact: true }).click();
  await expect(ui.locator(".activity-row")).toHaveCount(4);
  await expect(
    ui.locator(".tracker-service").first().locator(".tracker-stats b"),
  ).toHaveText(["2", "1"]);
  await expect(ui.locator(".feed")).not.toContainText("example.invalid");
  await expect(ui.locator(".feed")).not.toContainText("Mixpanel");
  await ui.getByRole("button", { name: "Save report" }).click();
  await ui.getByLabel(/Daily totals only/).uncheck();
  const preview = ui.locator(".export-preview");
  await expect(preview.locator(".export-totals strong")).toHaveText([
    "4",
    "2",
    "0",
    "0",
    "0",
  ]);
  await expect(preview).toContainText("Google Analytics");
  await expect(preview).not.toContainText("Mixpanel");
  await ui.getByLabel("From date").fill("");
  await expect(ui.getByText("Download JSON")).toBeDisabled();
  await ui.getByRole("button", { name: "Today", exact: true }).click();
  let summaryText = "";
  for await (const chunk of await downloadJson())
    summaryText += chunk.toString();
  const summary = JSON.parse(summaryText);
  assert.equal(summary.events, undefined);
  assert.equal(summary.scope.website, "https://shop.example");
  assert.equal(summary.scope.filter, "Known trackers");
  assert.equal(summary.trackers.length, 3);
  assert.equal(summary.daily[0].matches, 2);
  assert.equal(summary.comparison.earlier.attempts + summary.comparison.later.attempts, 4);
  await expect(preview.locator(".comparison")).toContainText("Later half");
  for (const value of [
    email,
    phone,
    password,
    "other.invalid",
    "example.invalid",
    "Mixpanel",
  ])
    assert.ok(!summaryText.includes(value));
  await ui.emulateMedia({ media: "print" });
  await expect(ui.locator(".export-controls")).toBeHidden();
  const pdf = await ui.pdf({
    format: "A4",
    printBackground: true,
    path: process.env.PSS_EXPORT_CAPTURE ? "docs/sample-report.pdf" : undefined,
  });
  assert.ok(pdf.length > 1000);
  await ui.emulateMedia({ media: "screen" });
  if (process.env.PSS_EXPORT_CAPTURE)
    await preview.screenshot({ path: "docs/export.png" });
  await ui.getByLabel("Include individual events in JSON").check();
  await ui.getByLabel(/Daily totals only/).check();
  await expect(ui.getByLabel("Include individual events in JSON")).toBeDisabled();
  await expect(preview).not.toContainText("Google Analytics");
  await expect(preview).not.toContainText("shop.example");
  let reducedText = "";
  for await (const chunk of await downloadJson())
    reducedText += chunk.toString();
  const reduced = JSON.parse(reducedText);
  assert.deepEqual(reduced.totals, summary.totals);
  assert.deepEqual(reduced.daily, summary.daily);
  assert.equal(reduced.comparison, undefined);
  await expect(preview.locator(".comparison")).toHaveCount(0);
  assert.doesNotMatch(reducedText, /https?:|Google Analytics|generatedAt|timeZone|"events"/);
  await ui.getByRole("button", { name: "Close", exact: true }).click();
  console.log("Filtered report preview, dates, JSON summary and PDF passed");
  if (process.env.PSS_TRACKER_CAPTURE)
    await ui.locator(".feed").screenshot({ path: "docs/trackers.png" });
  await ui.locator(".activity-row summary").first().click();
  await expect(ui.locator("details[open] .why")).toContainText("address alone");
  for (const [code, category] of [
    ["hi", "विज्ञापन"],
    ["gu", "જાહેરાત"],
    ["en", "Advertising"],
  ]) {
    await selectLanguage(ui, code);
    await expect(ui.locator(".tracker-summary")).toContainText(category);
    await expect(ui.locator(".activity-row")).toHaveCount(4);
  }
  await ui.setViewportSize({ width: 375, height: 800 });
  assert.ok(
    await ui.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  );
  await ui.getByRole("button", { name: "Save report" }).click();
  assert.ok(
    await ui.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  );
  await ui.getByRole("button", { name: "Close", exact: true }).click();
  await ui.getByText("Data flow map", { exact: true }).click();
  await expect(ui.locator(".flow-map .tracker-tag")).toHaveCount(2);
  await ui.getByText("Website reports", { exact: true }).click();
  await expect(ui.locator(".report .tracker-service")).toHaveCount(3);
  await ui.getByRole("button", { name: "View activity" }).last().click();
  await ui.getByLabel("Website", { exact: true }).selectOption("");
  console.log(
    "Offline tracker labels, source isolation, lookalikes, translations, map and report passed",
  );
  await ui.getByText("Clear all history").click();
  await waitForCount(0);
  await ui.getByRole("button", { name: "Weekly summary", exact: true }).click();
  await expect(weekly).toContainText("No saved activity for these days");
  await expect(weekly.locator(".week-rank")).toHaveCount(0);
  console.log("Weekly totals, retention, small screen and clearing passed");
  assert.equal((await history()).events.length, 0);
  await expect.poll(badge).toBe("");
  // The original site is paused. Leave another monitored tab open across reload.
  const stale = await context.newPage();
  await stale.goto(payment);
  const staleTarget = (
    await browserClient.send("Target.getTargets", {
      filter: [{ type: "tab" }, { exclude: true }],
    })
  ).targetInfos.find((t) => t.url.startsWith(payment));
  assert.ok(staleTarget);
  await browserClient.send("Extensions.triggerAction", {
    id,
    targetId: staleTarget.targetId,
  });
  const popup = await context.newPage();
  await popup.goto("chrome-extension://" + id + "/popup.html");
  await stale.bringToFront();
  await popup.reload();
  await popup.getByText("Activate on this tab").click({ timeout: 5000 });
  await expect(popup.getByText(/Checking requests/)).toBeVisible();
  const client = await context.newCDPSession(stale);
  await client.send("Runtime.enable");
  let exceptions = 0;
  client.on("Runtime.exceptionThrown", () => {
    exceptions++;
  });
  const previous = await ui.evaluate(() =>
    chrome.runtime.sendMessage({ type: "GET_EXTENSION_STATUS" }),
  );
  await ui.evaluate(() => {
    setTimeout(() => chrome.runtime.reload(), 20);
  });
  await page.waitForTimeout(2000);
  const installed = await browserClient.send("Extensions.getExtensions");
  console.log(
    "Reload status",
    installed.extensions.filter((e) => e.id === id).map((e) => e.enabled),
  );
  assert.ok(installed.extensions.some((e) => e.id === id && e.enabled));
  const restored = await context.newPage();
  await restored.goto("chrome-extension://" + id + "/dashboard.html");
  await restored.getByText("Live activity").waitFor({ timeout: 5000 });
  const next = await restored.evaluate(() =>
    chrome.runtime.sendMessage({ type: "GET_EXTENSION_STATUS" }),
  );
  assert.ok(next.serviceWorkerStartedAt > previous.serviceWorkerStartedAt);
  const persisted = await restored.evaluate(() =>
    chrome.runtime.sendMessage({ type: "PSS_HISTORY" }),
  );
  assert.equal(persisted.retentionMs, 3600000);
  assert.equal(persisted.networkEvents.length, 0);
  await stale.locator("[type=email]").fill("reload@example.invalid");
  await stale.waitForTimeout(700);
  await stale.reload();
  await stale.waitForTimeout(300);
  assert.equal(
    exceptions,
    0,
    "Uncaught exception in tab after extension reload",
  );
  const afterReload = await restored.evaluate(() =>
    chrome.runtime.sendMessage({ type: "PSS_HISTORY" }),
  );
  assert.equal(afterReload.events.length, 0);
  console.log("Extension reload and stale tab cleanup passed");
  console.log("Worker recovery, dashboard, retention, export and clear passed");
  await stale.bringToFront();
  await browserClient.send("Extensions.triggerAction", {
    id, targetId: staleTarget.targetId,
  });
  const controls = await context.newPage();
  await controls.goto("chrome-extension://" + id + "/popup.html");
  await stale.bringToFront();
  await controls.reload();
  assert.equal(persisted.globalEnabled, false);
  await controls.getByText("Settings and history", {exact:true}).click();
  await controls.getByText("Resume all monitoring").click();
  await expect(controls.getByText("Pause all monitoring")).toBeVisible();
  await controls.getByText("Settings and history", {exact:true}).click();
  await controls.getByText("Activate on this tab").click({ timeout: 5000 });
  await expect(controls.getByText(/Checking requests/)).toBeVisible();
  await controls.getByText("Settings and history", {exact:true}).click();
  await controls.getByLabel("Include unmatched requests for this site this session").click();
  await expect(controls.getByLabel("Include unmatched requests for this site this session")).toBeChecked();
  await controls.getByText("Settings and history", {exact:true}).click();
  await checkProtection(stale, controls, hits, payment, origin);
  await controls.evaluate(() => chrome.storage.session.set({
    pss_m1_state_v1: { broken: true },
  }));
  const recovered = await controls.evaluate(() =>
    chrome.runtime.sendMessage({type: "PSS_HISTORY"}));
  assert.equal(recovered.globalEnabled, false);
  assert.deepEqual(recovered.pausedOrigins, []);
  await expect(controls.getByText(/Monitoring paused for review/)).toBeVisible();
  await expect.poll(() => stale.evaluate(() => window.dispatchEvent(
    new CustomEvent("pss:live", { cancelable: true, detail: "strict" }),
  ))).toBe(true);
  await stale.locator("#standalone").fill("paused@example.invalid");
  assert.equal(await stale.evaluate(async () =>
    (await fetch("/after-recovery", { method: "POST", body: "paused@example.invalid" })).status), 200);
  assert.ok(hits.includes("/after-recovery"));
  const stoppedHistory = await controls.evaluate(() =>
    chrome.runtime.sendMessage({type: "PSS_HISTORY"}));
  assert.equal(stoppedHistory.networkEvents.length, 0);
  console.log("Corrupt history recovery paused monitoring");
} finally {
  await context.close();
  server.close();
  second.close();
}
