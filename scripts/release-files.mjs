import assert from "node:assert/strict";
import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { JSDOM } from "jsdom";
import { zipSync, unzipSync } from "fflate";

const read = path => readFileSync(path, "utf8");
const json = path => JSON.parse(read(path));
// Windows checkouts and generated HTML can contain CRLF or CRCRLF.
const canonicalText = bytes => Buffer.from(bytes.toString("utf8").replace(/\r+\n/g, "\n"));
export const version = json("package.json").version;
const icons = Object.fromEntries([16, 24, 32, 48, 128].map(size => [size, "icons/icon-" + size + ".png"]));

export function validateManifest(manifest, lock = json("package-lock.json")) {
  assert.match(version, /^\d+\.\d+\.\d+$/);
  for (const v of [manifest.version, lock.version, lock.packages[""].version])
    assert.equal(v, version, "Release version mismatch");
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.action.default_popup, "popup.html");
  assert.deepEqual(manifest.background, {service_worker: "service-worker.js", type: "module"});
  assert.deepEqual(manifest.icons, icons);
  assert.deepEqual(manifest.action.default_icon, icons);
  assert.deepEqual(manifest.permissions, ["activeTab", "scripting", "storage"]);
  assert.deepEqual(manifest.optional_permissions, ["webRequest"]);
  assert.deepEqual(manifest.optional_host_permissions, ["http://*/*", "https://*/*"]);
  assert.equal(manifest.incognito, "not_allowed");
  const reviewed = ["incognito", "manifest_version", "name", "version", "description", "action", "background",
    "permissions", "optional_permissions", "optional_host_permissions", "icons"];
  for (const key of Object.keys(manifest))
    assert(reviewed.includes(key), "Review new manifest field: " + key);
  assert.deepEqual(Object.keys(manifest.action).sort(), ["default_icon", "default_popup", "default_title"]);
  assert(manifest.description.length > 0 && manifest.description.length <= 132);
}

export function collectBundle(root = "dist") {
  assert(lstatSync(root).isDirectory(), "Expected build directory");
  const required = new Set(["manifest.json", "service-worker.js", "page-monitor.js",
    "content-field-monitor.js", "dashboard.html", "popup.html", ...Object.values(icons), "setup/index.html"]);
  const theme = ["manrope.woff2", "manrope-license.txt", "shield.svg", "wave.svg"];
  for (const name of theme) required.add("theme/" + name);
  const images = new Set(["practice", "activate", "monitor", "match"].map(name => "setup/" + name + ".png"));
  for (const name of images) required.add(name);
  const files = new Map();
  function visit(prefix) {
    for (const item of readdirSync(join(root, prefix), {withFileTypes: true})) {
      const name = prefix + item.name;
      if (item.isDirectory() && ["assets", "icons", "setup", "theme"].includes(name)) {
        visit(name + "/");
        continue;
      }
      assert(item.isFile() && (required.has(name) || /^assets\/[\w-]+\.(js|css)$/.test(name)),
        "Unexpected build entry: " + name);
      const bytes = readFileSync(join(root, name));
      assert(bytes.length, "Empty file: " + name);
      files.set(name, /\.(html|json)$/.test(name) ? canonicalText(bytes) : bytes);
    }
  }
  visit("");
  for (const file of required) assert(files.has(file), "Missing " + file);
  for (const file of theme) {
    assert(files.get("theme/" + file).equals(readFileSync(join("site", file))), "Theme drift: " + file);
  }
  const manifest = JSON.parse(files.get("manifest.json"));
  validateManifest(manifest);
  assert.deepEqual(manifest, json("extension/manifest.json"), "Manifest drift");
  for (const [size, path] of Object.entries(icons)) {
    const png = files.get(path);
    assert.equal(png.readUInt32BE(16), Number(size), path);
    assert.equal(png.readUInt32BE(20), Number(size), path);
  }
  const refs = new Set();
  for (const name of ["popup.html", "dashboard.html", "setup/index.html"]) {
    const { window } = new JSDOM(files.get(name), {url: "https://package.invalid/" + name});
    try {
      const doc = window.document;
      assert(!doc.querySelector("script:not([src]),base,iframe,object,embed,meta[http-equiv],form,[srcset]"),
        "Unexpected embedded content");
      for (const el of doc.querySelectorAll("*"))
        assert(!el.getAttributeNames().some(attr => /^on/i.test(attr)), "Unexpected inline handler");
      assert.equal(doc.scripts.length, name === "setup/index.html" ? 0 : 1, "Unexpected script count");
      if (name !== "setup/index.html") assert(doc.querySelector('script[type="module"][src]'), "Missing entry script");
      for (const el of doc.querySelectorAll("[src],[href]")) {
        const url = new URL(el.getAttribute("src") ?? el.getAttribute("href"), doc.URL);
        const path = url.pathname.slice(1);
        assert(url.origin === "https://package.invalid" && files.has(path), "Invalid reference in " + name);
        refs.add(path);
      }
    } finally {
      window.close();
    }
  }
  for (const name of files.keys()) {
    if (name.startsWith("assets/") || images.has(name)) assert(refs.has(name), "Unused asset: " + name);
  }
  const notices = ["react", "react-dom", "scheduler", "tailwindcss"]
    .map(name => name + "\n\n" + read("node_modules/" + name + "/LICENSE"));
  files.set("THIRD-PARTY-NOTICES.txt", canonicalText(notices.join("\n\n")));
  files.set("LICENSE.txt", canonicalText(readFileSync("LICENSE")));
  return files;
}

export function archive(files) {
  const entries = Object.fromEntries([...files.keys()].sort().map(name => [name, files.get(name)]));
  const zip = zipSync(entries, {mtime: new Date(2000, 0, 1), level: 6});
  const extracted = unzipSync(zip);
  assert.deepEqual(Object.keys(extracted).sort(), Object.keys(entries));
  for (const [name, bytes] of files)
    assert(bytes.equals(extracted[name]), "Archive mismatch: " + name);
  return {zip, extracted};
}
