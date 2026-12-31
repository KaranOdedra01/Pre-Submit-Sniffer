import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { archive, collectBundle, validateManifest, version } from "../scripts/release-files.mjs";

const manifest = JSON.parse(readFileSync("dist/manifest.json"));
test("locked ZIP and HTML tooling exclude the audited advisory ranges", () => {
  const { packages } = JSON.parse(readFileSync("package-lock.json", "utf8"));
  // Check nested copies too. These floors cover GHSA-px8p-9vwx-vf98 and
  // GHSA-wp8c-jm64-5g84, independently of registry access during packaging.
  for (const [path, pkg] of Object.entries(packages)) {
    if (!/node_modules\/(fflate|parse5)$/.test(path)) continue;
    const [major, minor, patch] = pkg.version.split(".").map(Number);
    assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
    if (path.endsWith("/fflate")) {
      assert.ok(major > 0 || minor > 8 || (minor === 8 && patch >= 3), path);
    } else {
      assert.ok(major > 8 || (major === 8 && (minor > 1 || (minor === 1 && patch >= 1))), path);
    }
  }
});
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "pss-package-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  cpSync("dist", dir, { recursive: true });
  return dir;
}

test("store listing matches the manifest and has the review assets", () => {
  const listing = readFileSync("docs/web-store.md", "utf8");
  for (const value of [manifest.name, manifest.description, ...manifest.permissions,
    ...manifest.optional_permissions, "https://github.com/KaranOdedra01/Pre-Submit-Sniffer/blob/main/docs/privacy-policy.md"])
    assert(listing.includes(value), "Store listing missing " + value);
  for (const [path, width, height] of [["docs/store/dashboard.png", 1280, 800],
    ["docs/store/investigation.png", 1280, 800], ["docs/store/flow.png", 1280, 800],
    ["docs/store/controls.png", 1280, 800],
    ["docs/store/icon-128.png", 128, 128],
    ["docs/store/tile.png", 440, 280], ["dist/icons/icon-128.png", 128, 128]]) {
    const png = readFileSync(path);
    assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
    assert.equal(png.readUInt32BE(16), width);
    assert.equal(png.readUInt32BE(20), height);
    if (path === "docs/store/icon-128.png") assert.equal(png[25], 6, "Store icon needs alpha");
    if (width > 128) assert.equal(png[25], 2, "Use RGB without alpha for " + path);
  }
});

test("store policy, disclosure translations and guide are present", () => {
  for (const path of ["README.md", "docs/github-readme.md", "docs/privacy-policy.md",
    "docs/release-" + version + ".md", "docs/web-store.md"]) {
    const content = readFileSync(path, "utf8");
    for (const name of ["Karan Odedra", "Vishal Nakum"]) assert(content.includes(name), path + " missing " + name);
  }
  const policy = readFileSync("docs/privacy-policy.md", "utf8");
  for (const phrase of [version, "Limited Use", "Karan Odedra", "mailto:", "unmatched", "browser restart"])
    assert(policy.includes(phrase), "Policy missing " + phrase);
  const messages = JSON.parse(readFileSync("extension/src/messages.json", "utf8"));
  for (const prefix of ["We compare email", "Field activity, matches", "Close without activating",
    "Include unmatched requests", "Chrome supplies request URLs", "Resuming covers all"]) {
    const key = Object.keys(messages).find(k => k.startsWith(prefix));
    for (const lang of ["hi", "gu"]) assert(messages[key]?.[lang]?.trim(), prefix + " in " + lang);
  }
  const guide = readFileSync("dist/setup/index.html", "utf8");
  assert.match(guide, /Activate on this tab/);
  assert.doesNotMatch(guide, /Developer mode|Load unpacked|Download ZIP/);
});

test("produces repeatable ZIPs with a root manifest, bundled entry points and notices", () => {
  const files = collectBundle();
  const { zip, extracted } = archive(files);
  assert.deepEqual(archive(new Map([...files].reverse())).zip, zip);
  assert.equal(JSON.parse(Buffer.from(extracted["manifest.json"])).version, version);
  for (const name of ["popup.html", "dashboard.html", "service-worker.js", "page-monitor.js",
    "content-field-monitor.js", "THIRD-PARTY-NOTICES.txt", "LICENSE.txt"])
    assert(extracted[name].length);
  assert(!Object.keys(extracted).some(name => name.startsWith("dist/") || name.startsWith("extension/")));
});

test("includes only reviewed local theme files and preserves the font license", t => {
  const dir = fixture(t);
  const files = collectBundle(dir);
  for (const name of ["manrope.woff2", "manrope-license.txt", "shield.svg", "wave.svg"])
    assert(files.get("theme/" + name).equals(readFileSync("site/" + name)));
  writeFileSync(join(dir, "theme/shield.svg"), "<svg/>");
  assert.throws(() => collectBundle(dir), /Theme drift/);
});

test("packages Windows and Unix text identically without rewriting scripts or images", t => {
  const dir = fixture(t);
  const expected = archive(collectBundle(dir)).zip;
  for (const name of ["manifest.json", "popup.html", "dashboard.html", "setup/index.html"]) {
    const path = join(dir, name);
    writeFileSync(path, readFileSync(path, "utf8").replace(/\r*\n/g, name.endsWith(".html") ? "\r\r\n" : "\r\n"));
  }
  const files = collectBundle(dir);
  assert.deepEqual(archive(files).zip, expected);
  for (const name of ["LICENSE.txt", "THIRD-PARTY-NOTICES.txt"]) assert(!files.get(name).includes(13));
  for (const name of ["service-worker.js", "icons/icon-128.png"])
    assert.deepEqual(files.get(name), readFileSync(join(dir, name)));
});

test("rejects manifest and lockfile drift", () => {
  assert.throws(() => validateManifest({...manifest, version: "0.0.0"}), /version mismatch/);
  const lock = JSON.parse(readFileSync("package-lock.json"));
  lock.packages[""].version = "0.0.0";
  assert.throws(() => validateManifest(manifest, lock), /version mismatch/);
});

test("requires review of expanded permissions and changed entry points", () => {
  for (const change of [{host_permissions: ["<all_urls>"]}, {optional_permissions: ["tabs"]},
    {permissions: [...manifest.permissions, "tabs"]}, {background: {service_worker: "other.js"}}])
    assert.throws(() => validateManifest({...manifest, ...change}));
});

test("requires explicit review of new manifest capabilities", () => {
  for (const change of [{oauth2: {}}, {chrome_url_overrides: {}}, {sandbox: {}},
    {action: {...manifest.action, new_field: true}}])
    assert.throws(() => validateManifest({...manifest, ...change}));
});

test("rejects inline handlers, refresh redirects, forms and extra local scripts", t => {
  const dir = fixture(t);
  const path = join(dir, "popup.html");
  const html = readFileSync(path, "utf8");
  for (const extra of ['<img onError="void 0">', '<meta http-equiv="refresh" content="0">',
    '<form></form>', '<script src="page-monitor.js"></script>', '<img srcset="remote.png 2x">']) {
    writeFileSync(path, html + extra);
    assert.throws(() => collectBundle(dir), /Unexpected/);
  }
});

test("rejects private files, source maps and orphaned scripts", t => {
  const dir = fixture(t);
  for (const name of [".env", "assets/bundle.js.map", "assets/unused.js"]) {
    const path = join(dir, name);
    writeFileSync(path, "synthetic");
    assert.throws(() => collectBundle(dir), /Unexpected build entry|Unused asset/);
    rmSync(path);
  }
});

test("refuses a missing monitor", t => {
  const dir = fixture(t);
  rmSync(join(dir, "page-monitor.js"));
  assert.throws(() => collectBundle(dir), /Missing page-monitor/);
});

test("rejects broken references and remote or inline scripts", t => {
  const dir = fixture(t);
  const popup = join(dir, "popup.html");
  const html = readFileSync(popup, "utf8");
  writeFileSync(popup, html.replace(/src="[^"]+"/, 'src="https://synthetic.invalid/demo.js"'));
  assert.throws(() => collectBundle(dir), /Invalid reference/);
  for (const tag of ['<link rel="stylesheet" href="./missing.css">', "<script>void 0</script>"]) {
    writeFileSync(popup, html + tag);
    assert.throws(() => collectBundle(dir), /Invalid reference|Unexpected embedded content/);
  }
});
