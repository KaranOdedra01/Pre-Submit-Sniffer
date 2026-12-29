import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { archive, collectBundle, version } from "./release-files.mjs";

const { zip, extracted } = archive(collectBundle());
const filename = "Pre-Submit-Sniffer-" + version + ".zip";
const checksum = createHash("sha256").update(zip).digest("hex");
if (process.argv.includes("--test")) {
  const dir = mkdtempSync(join(tmpdir(), "pss-release-"));
  try {
    // Only entries verified against the allowlisted build can reach the filesystem.
    for (const [name, data] of Object.entries(extracted)) {
      const path = join(dir, name);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, data);
    }
    for (const suite of ["compatibility", "browser", "browser-observation", "dashboard", "store-privacy"]) {
      const result = spawnSync(process.execPath, ["tests/" + suite + ".mjs"], {
        stdio: "inherit", env: { ...process.env, PSS_TEST_EXTENSION: dir },
      });
      if (result.error) throw result.error;
      if (result.status !== 0) throw new Error("Packaged extension failed " + suite);
    }
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
}
mkdirSync("release", {recursive: true});
writeFileSync(join("release", filename), zip);
writeFileSync(join("release", filename + ".sha256"), checksum + "  " + filename + "\n");
console.log("Verified", Object.keys(extracted).length, "files in", filename, checksum);
