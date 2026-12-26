import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { archive, collectBundle, validateManifest, version } from "../scripts/release-files.mjs";

const manifest = JSON.parse(readFileSync("dist/manifest.json"));
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "pss-package-test-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  cpSync("dist", dir, { recursive: true });
  return dir;
}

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
  for (const tag of ['<script src="https://synthetic.invalid/demo.js"></script>',
    '<link rel="stylesheet" href="./missing.css">', "<script>void 0</script>"]) {
    writeFileSync(popup, html + tag);
    assert.throws(() => collectBundle(dir), /Invalid reference|Unexpected embedded content/);
  }
});
