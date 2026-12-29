import { chromium } from "@playwright/test";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const browser = await chromium.launch({channel: "chromium"});
try {
  const page = await browser.newPage({viewport: {width: 440, height: 280}});
  await page.goto(pathToFileURL("docs/store/tile.html").href);
  await page.screenshot({path: "docs/store/tile.png"});
  await page.setViewportSize({width: 128, height: 128});
  await page.setContent('<style>body{margin:0}img{margin:16px;width:96px;height:96px}</style><img src="../../extension/public/icons/icon-128.png">');
  const img = page.locator("img");
  await img.evaluate(el => el.decode());
  assert.deepEqual(await img.boundingBox(), {x:16, y:16, width:96, height:96});
  await page.screenshot({path: "docs/store/icon-128.png", omitBackground: true});
} finally {
  await browser.close();
}
