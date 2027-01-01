import { createHash } from "node:crypto";
import { runInContext } from "node:vm";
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

test("the verified homepage has one canonical and no conflicting Googlebot directives", () => {
  assert.equal(doc.head.querySelectorAll('link[rel~="canonical"]').length, 1);
  assert.equal(doc.head.querySelectorAll('meta[name="google-site-verification"]').length, 1);
  assert(meta("google-site-verification").trim());
  assert.equal(doc.querySelectorAll('meta[name="googlebot" i],meta[name="robots" i]').length, 1);
  assert.equal(doc.querySelectorAll("base, meta[http-equiv=refresh i]").length, 0);
});

test("home links have a visible name and screenshots describe their content", () => {
  for (const section of ["header", "footer"]) {
    const home = doc.querySelector(section + " a.brand");
    assert.equal(home.textContent.trim(), "Pre-Submit Sniffer");
    assert(doc.querySelector(home.hash));
  }
  for (const image of doc.querySelectorAll("figure a img, img.art"))
    assert(image.alt.trim(), image.src);
});

test("canonical URL, software metadata and README agree with the page", () => {
  assert.equal(doc.querySelector("link[rel=canonical]").getAttribute("href"), url);
  assert.equal(meta("og:url"), url);
  assert.equal(doc.querySelectorAll("h1").length, 1);
  const app = JSON.parse(doc.querySelector('script[type="application/ld+json"]').textContent);
  assert.equal(app["@type"], "SoftwareApplication");
  const version = JSON.parse(read("package.json")).version;
  assert.equal(app.softwareVersion, version);
  assert.equal(doc.querySelector(".version").textContent, "v" + version);
  assert(read("README.md").includes(app.downloadUrl));
  assert(read("docs/release-" + version + ".md").includes(version));
  assert.equal(doc.querySelector("footer .credits").textContent, "Created and managed by Karan Odedra and Vishal Nakum");
  assert.deepEqual(app.creator.map(person => person.name), ["Karan Odedra", "Vishal Nakum"]);
  assert.equal(app.url, url);
  assert.equal(app.description, meta("description"));
  assert.equal(app.image, meta("og:image"));
  assert.equal(app.screenshot, doc.querySelector("figure img").src);
  const downloads = [...doc.querySelectorAll("a.primary")];
  assert.equal(downloads.length, 2);
  for (const link of downloads) assert.equal(link.href, app.downloadUrl);
  assert(doc.querySelector('a[href="' + app.downloadUrl + '.sha256"]'));
  assert(doc.querySelector('a[href$="/releases/tag/v' + app.softwareVersion + '"]'));
  assert(doc.querySelector('footer a[href$="/blob/main/docs/privacy-policy.md"]'));
  assert(read("docs/privacy-policy.md").includes("Limited Use"));
  assert(app.downloadUrl.endsWith("/Pre-Submit-Sniffer-" + app.softwareVersion + ".zip"));
  const readme = read("README.md");
  for (const fragment of ["", "#screenshots", "#install"]) {
    assert(readme.includes("(" + url + fragment + ")"));
    if (fragment) assert(doc.querySelector(fragment));
  }
});

test("the site and both READMEs link the official badge to the published Edge extension", () => {
  const listing = "https://microsoftedge.microsoft.com/addons/detail/presubmit-sniffer/agobegaphggjopgjplcmgoobbljkcblm";
  const app = JSON.parse(doc.querySelector('script[type="application/ld+json"]').textContent);
  assert.equal(app.installUrl, listing);
  for (const container of [".actions", "#install"]) {
    const image = doc.querySelector(container + " a.edge-badge img");
    assert.equal(image.parentElement.href, listing);
    assert.equal(image.src, url + "edge-add-ons.png");
    assert.match(image.alt, /Microsoft Edge Add-ons/);
    assert.equal(image.closest("[data-reveal]"), null);
  }
  const badge = readFileSync("site/edge-add-ons.png");
  assert.equal(createHash("sha256").update(badge).digest("hex"),
    "aec0b32d7f8e658b7d2b226be5b1befffdcc43cbe9334882e4e3d3ace40dc458");
  for (const file of ["README.md", "docs/github-readme.md"]) {
    const page = new JSDOM(read(file), { url }).window.document;
    const image = page.querySelector('a img[src="site/edge-add-ons.png"]');
    assert.equal(image.parentElement.href, listing);
    assert.match(image.alt, /Microsoft Edge Add-ons/);
  }
  assert(doc.querySelector('footer a[href="edge-privacy.html"]'));
  assert.match(read("site/edge-privacy.html"), /Pre-Submit Sniffer.*Microsoft Edge/);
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

test("homepage keeps the diagram and demo local and defers gallery images", () => {
  for (const el of doc.querySelectorAll('img[src],script[src],link[rel="stylesheet"],link[rel="preload"]')) {
    const asset = new URL(el.src || el.href);
    assert(asset.href.startsWith(url));
    assert(readFileSync("site/" + asset.href.slice(url.length)).length);
  }
  assert.equal(doc.querySelectorAll("figure img[loading=lazy][width][height]").length, 3);
  assert.equal(doc.querySelectorAll("form,iframe,video").length, 0);
  for (const link of doc.querySelectorAll('a[href^="#"]')) assert(doc.querySelector(link.hash));
  assert.match(read("site/style.css"), /prefers-reduced-motion/);
});

test("visitors can try every mode, resolve a warning, pause motion and dismiss navigation", () => {
  const dom = new JSDOM(read("site/index.html"), {url, runScripts:"outside-only"});
  const {window} = dom;
  try {
    window.matchMedia = () => ({ matches:true, addEventListener() {} });
    runInContext(read("site/motion.js"), dom.getInternalVMContext());
    const find = selector => window.document.querySelector(selector);
    find(".menu").click();
    assert.equal(find(".menu").getAttribute("aria-expanded"), "true");
    window.document.dispatchEvent(new window.KeyboardEvent("keydown", {key:"Escape"}));
    assert.equal(find(".menu").getAttribute("aria-expanded"), "false");
    find(".motion").click();
    assert(find("html").classList.contains("still"));
    find(".motion").click();
    assert(!find("html").classList.contains("still"));
    for (const choice of ["cancel", "allow"]) {
      find("[data-mode=warn]").click();
      assert(!find(".decision").hidden);
      find("button[value=" + choice + "]").click();
      assert(find(".decision").hidden);
      assert(find(".outcome").textContent.includes(choice));
    }
    find("[data-mode=strict]").click();
    assert.match(find(".outcome").textContent, /stop/);
    find("[data-mode=monitor]").click();
    assert.match(find(".outcome").textContent, /observed/);
    assert.equal(window.document.querySelectorAll("[aria-pressed=true]").length, 1);
  } finally {
    window.close();
  }
});
