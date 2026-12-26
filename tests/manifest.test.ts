import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

interface ManifestShape {
  manifest_version?: unknown;
  name?: unknown;
  version?: unknown;
  action?: {
    default_popup?: unknown;
  };
  background?: {
    service_worker?: unknown;
    type?: unknown;
  };
  permissions?: unknown;
  optional_permissions?: unknown;
  optional_host_permissions?: unknown;
  host_permissions?: unknown;
  content_scripts?: unknown;
  externally_connectable?: unknown;
  web_accessible_resources?: unknown;
}

describe("WS2 Manifest V3 configuration", () => {
  const manifestPath = resolve(process.cwd(), "extension/manifest.json");
  const manifest = JSON.parse(
    readFileSync(manifestPath, "utf8"),
  ) as ManifestShape;

  it("declares Manifest V3 popup and module service worker", () => {
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.name).toBe("Pre-Submit Sniffer");
    expect(typeof manifest.version).toBe("string");
    expect(manifest.action?.default_popup).toBe("popup.html");
    expect(manifest.background?.service_worker).toBe("service-worker.js");
    expect(manifest.background?.type).toBe("module");
  });

  it("requests only minimal WS2 permissions with optional per-origin host ceiling and no broad host access", () => {
    expect(manifest.permissions).toEqual(["activeTab", "scripting", "storage"]);
    expect(manifest.optional_host_permissions).toEqual([
      "http://*/*",
      "https://*/*",
    ]);
    expect(manifest.optional_host_permissions).not.toContain("<all_urls>");
    expect(manifest.optional_permissions).toEqual(["webRequest"]);
    expect(manifest.host_permissions).toBeUndefined();
    expect(manifest.content_scripts).toBeUndefined();
    expect(manifest.externally_connectable).toBeUndefined();
    expect(manifest.web_accessible_resources).toBeUndefined();
  });

  it("references existing popup and service worker entry files", () => {
    expect(
      existsSync(resolve(process.cwd(), "extension/popup.html")),
    ).toBe(true);
    expect(
      existsSync(
        resolve(process.cwd(), "extension/src/background/service-worker.ts"),
      ),
    ).toBe(true);
  });
});
