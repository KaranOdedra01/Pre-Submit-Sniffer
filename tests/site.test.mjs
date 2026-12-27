import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";

const url = "https://karanodedra01.github.io/Pre-Submit-Sniffer/";
const read = path => readFileSync(path, "utf8");
const doc = new JSDOM(read("site/index.html"), { url }).window.document;
const meta = key => {
  const tags = doc.querySelectorAll('meta[name="' + key + '"],meta[property="' + key + '"]');
  assert.equal(tags.length, 1, key);
  assert(tags[0].content.trim(), key);
  return tags[0].content;
};

test("canonical URL, software metadata and README agree with the page", () => {
  assert.equal(doc.querySelector("link[rel=canonical]").getAttribute("href"), url);
  assert.equal(meta("og:url"), url);
  assert.equal(doc.querySelectorAll("h1").length, 1);
  const app = JSON.parse(doc.querySelector('script[type="application/ld+json"]').textContent);
  assert.equal(app["@type"], "SoftwareApplication");
  assert.equal(app.url, url);
  assert.equal(app.description, meta("description"));
  assert.equal(app.image, meta("og:image"));
  assert.equal(app.screenshot, doc.querySelector("figure img").src);
  assert.equal(app.downloadUrl, doc.querySelector(".primary").href);
  assert(app.downloadUrl.endsWith("/Pre-Submit-Sniffer-" + app.softwareVersion + ".zip"));
  const readme = read("README.md");
  for (const fragment of ["", "#screenshots", "#install"]) {
    assert(readme.includes("(" + url + fragment + ")"));
    if (fragment) assert(doc.querySelector(fragment));
  }
});

test("Open Graph and X reference the same full-size PNG and accessible description", () => {
  assert.equal(meta("twitter:card"), "summary_large_image");
  assert.equal(meta("og:type"), "website");
  assert.equal(meta("og:title"), doc.title);
  assert.equal(meta("og:description"), meta("description"));
  for (const key of ["title", "description", "image", "image:alt"])
    assert.equal(meta("og:" + key), meta("twitter:" + key));
  assert.equal(meta("og:image"), url + "social-preview.png");
  const png = readFileSync("site/social-preview.png");
  assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  assert.equal(meta("og:image:type"), "image/png");
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1200, 630]);
  assert.equal(meta("og:image:width"), "1200");
  assert.equal(meta("og:image:height"), "630");
});

test("project crawler files point to the one canonical landing page", () => {
  assert.equal(meta("robots"), "index, follow, max-image-preview:large");
  const sitemap = url + "sitemap.xml";
  assert.equal(doc.querySelector('a[href="sitemap.xml"]').href, sitemap);
  const xml = new JSDOM(read("site/sitemap.xml"), { contentType: "application/xml" }).window.document;
  assert.equal(xml.documentElement.namespaceURI, "http://www.sitemaps.org/schemas/sitemap/0.9");
  assert.deepEqual([...xml.querySelectorAll("urlset > url > loc")].map(el => el.textContent), [url]);
  assert.deepEqual(read("site/sitemap.txt").trimEnd().split(/\r?\n/), [url]);
  const rules = read("site/robots.txt").split(/\r?\n/).filter(Boolean);
  assert.deepEqual(rules, ["User-agent: *", "Allow: " + new URL(url).pathname, "Sitemap: " + sitemap]);
});
