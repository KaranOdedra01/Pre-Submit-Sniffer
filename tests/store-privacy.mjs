/* global chrome */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "@playwright/test";

const directory = mkdtempSync(join(tmpdir(), "pss-migration-"));
const dist = resolve(process.env.PSS_TEST_EXTENSION || "dist");
const site = "https://migration.invalid";
const mode = "protection:" + site;
const rule = "fetch-rule:" + site + "/https://receiver.invalid";
const diagnostics = "diagnostics:" + site;

async function visit(check) {
  const context = await chromium.launchPersistentContext(directory, {
    channel: "chromium", headless: true, ignoreDefaultArgs: ["--disable-extensions"],
    args: ["--load-extension=" + dist, "--enable-unsafe-extension-debugging"],
  });
  try {
    const client = await context.browser().newBrowserCDPSession();
    const { id } = (await client.send("Extensions.getExtensions")).extensions[0];
    const page = context.pages()[0];
    await page.goto("chrome-extension://" + id + "/dashboard.html");
    const send = message => page.evaluate(m => chrome.runtime.sendMessage(m), message);
    const state = await send({type: "PSS_HISTORY"});
    await check(page, state, send);
  } finally {
    await context.close();
  }
}

try {
  await visit(async (page, state) => {
    assert.equal(state.globalEnabled, true);
    await page.evaluate(items => chrome.storage.local.set(items), {
      "ui-large": true,
      pss_m1_state_v1: {...state, pausedOrigins: [site], authorizedOrigins: [site],
        events: [{pageOrigin: site, sensitivityHint: "email"}]},
      pss_consent_v1: {globalEnabled: true, pausedOrigins: [site]},
      pss_review_consent: false, [mode]: "strict", [rule]: "allow",
    });
  });
  await visit(async (page, state, send) => {
    assert.equal(state.globalEnabled, false);
    assert.deepEqual(state.events, []);
    const saved = await page.evaluate(() => chrome.storage.local.get());
    assert.equal(saved["ui-large"], true);
    assert.equal(saved.pss_startup_v2.review, true);
    assert(!JSON.stringify(saved).includes(".invalid"));
    assert(!("pss_m1_state_v1" in saved));
    assert(!("pss_consent_v1" in saved));
    assert(!("pss_review_consent" in saved));
    assert((await send({type: "SET_GLOBAL_MONITORING", enabled: true})).ok);
    assert((await send({type: "SET_ORIGIN_PAUSED", pageOrigin: site, paused: true})).ok);
    await page.evaluate(items => chrome.storage.session.set(items), {
      [mode]: "strict", [rule]: "cancel", [diagnostics]: true,
    });
    assert(!JSON.stringify(await page.evaluate(() => chrome.storage.local.get())).includes(".invalid"));
  });
  await visit(async (page, state) => {
    assert.equal(state.globalEnabled, false);
    assert.deepEqual(state.pausedOrigins, []);
    assert.deepEqual(state.events, []);
    const saved = await page.evaluate(() => chrome.storage.session.get());
    assert(!JSON.stringify(saved).includes(".invalid"));
    assert.equal(saved.pss_review_consent, true);
  });
  console.log("Legacy activity removed, pauses preserved globally and site settings cleared across Chromium restarts");
} finally {
  rmSync(directory, {recursive: true, force: true, maxRetries: 3});
}
