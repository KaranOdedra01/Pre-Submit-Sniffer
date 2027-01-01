import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import assert from "node:assert/strict";

import { collectBundle, version } from "./release-files.mjs";
const read = (path) => readFileSync(path, "utf8");
const bundle = collectBundle();
const setup = read("docs/setup.md");
const chromeGuide = setup.split("## Desktop Chrome")[1];
assert(chromeGuide?.includes("chrome://extensions"), "Missing Chrome setup guide");
const base = "GitHub-Upload-" + version;
let out = base;
for (let n = 2; existsSync(out); n++) out = base + "-" + n;
function copy(from, to) {
  const dest = join(out, to);
  mkdirSync(dirname(dest), { recursive: true });
  copyFileSync(from, dest);
  assert(readFileSync(dest).equals(readFileSync(from)));
}
for (const [name, bytes] of bundle) {
  const dest = join(out, "extension", name);
  mkdirSync(dirname(dest), {recursive: true});
  writeFileSync(dest, bytes);
  assert(readFileSync(dest).equals(bytes));
}
copy("site/edge-add-ons.png", "site/edge-add-ons.png");
for (const name of [
  "setup-preview.png",
  "playground.png",
  "learning.png",
  "export.png",
  "privacy-policy.md",
  "release-" + version + ".md",
  "tracker-list.md",
  "detection-limitations.md",
]) {
  copy(join("docs", name), join("docs", name));
}
for (const [, file] of setup.matchAll(/\((setup\/[a-z]+\.(?:jpg|png))\)/g)) {
  copy(join("docs", file), join("docs", file));
}
writeFileSync(
  join(out, "README.md"),
  read("docs/github-readme.md")
    .replaceAll("{{version}}", version)
    .replace(
      "{{setup}}",
      chromeGuide.trimStart()
        .replaceAll("](setup/", "](docs/setup/")
        .replaceAll("](setup-preview.png)", "](docs/setup-preview.png)")
        .replace(/^#/gm, "##"),
    ),
);
console.log("Verified " + bundle.size + " files in " + out + "/extension");
