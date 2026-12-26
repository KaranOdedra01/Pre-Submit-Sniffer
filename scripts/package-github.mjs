import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import assert from "node:assert/strict";

const read = (path) => readFileSync(path, "utf8");
const manifest = JSON.parse(read("dist/manifest.json"));
const version = JSON.parse(read("package.json")).version;
assert.match(version, /^\d+\.\d+\.\d+$/);
assert.equal(manifest.version, version);
const base = "GitHub-Upload-" + version;
let out = base;
for (let n = 2; existsSync(out); n++) out = base + "-" + n;
const required = [
  "manifest.json",
  "service-worker.js",
  "page-monitor.js",
  "content-field-monitor.js",
  "dashboard.html",
  "popup.html",
  ...Object.values(manifest.icons),
  "setup/index.html",
  ...[
    ...read("docs/setup.md").matchAll(/\((setup\/[a-z]+\.(?:jpg|png))\)/g),
  ].map((m) => m[1]),
];
assert.equal(
  new Set(required.filter((file) => file.startsWith("setup/"))).size,
  19,
);
const files = readdirSync("dist", { recursive: true, withFileTypes: true });
const bundle = [];
for (const item of files) {
  if (item.isDirectory()) continue;
  assert(item.isFile(), "Unexpected link in build");
  const name = join(item.parentPath, item.name)
    .replaceAll("\\", "/")
    .slice("dist/".length);
  assert(
    required.includes(name) || /^assets\/[\w-]+\.(js|css)$/.test(name),
    "Unexpected build file: " + name,
  );
  bundle.push(name);
}
for (const name of required) assert(bundle.includes(name), "Missing " + name);
function copy(from, to) {
  const dest = join(out, to);
  mkdirSync(dirname(dest), { recursive: true });
  copyFileSync(from, dest);
  assert(readFileSync(dest).equals(readFileSync(from)));
}
for (const name of bundle) copy(join("dist", name), join("extension", name));
for (const name of [
  "playground.png",
  "learning.png",
  "export.png",
  "privacy-policy.md",
  "tracker-list.md",
  "detection-limitations.md",
]) {
  copy(join("docs", name), join("docs", name));
}
writeFileSync(
  join(out, "README.md"),
  read("docs/github-readme.md")
    .replaceAll("{{version}}", version)
    .replace(
      "{{setup}}",
      read("docs/setup.md")
        .replaceAll("](setup/", "](extension/setup/")
        .replace(/^#/gm, "##"),
    ),
);
const notices = ["react", "react-dom", "scheduler", "tailwindcss"].map(
  (name) => name + "\n\n" + read("node_modules/" + name + "/LICENSE"),
);
writeFileSync(
  join(out, "extension", "THIRD-PARTY-NOTICES.txt"),
  notices.join("\n\n"),
);
console.log(
  "Verified " + bundle.length + " built files in " + out + "/extension",
);
