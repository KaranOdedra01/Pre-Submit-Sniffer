import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { build as viteBuild, defineConfig, type Plugin } from "vite";

const rootDir = dirname(fileURLToPath(import.meta.url));
const extensionDir = resolve(rootDir, "extension");
const distDir = resolve(rootDir, "dist");

function copyManifestPlugin(): Plugin {
  return {
    name: "copy-extension-manifest",
    writeBundle() {
      const manifestSrc = resolve(extensionDir, "manifest.json");
      const manifestDest = resolve(distDir, "manifest.json");
      const parsed: unknown = JSON.parse(readFileSync(manifestSrc, "utf8"));

      if (
        typeof parsed !== "object" ||
        parsed === null ||
        !("manifest_version" in parsed) ||
        parsed.manifest_version !== 3
      ) {
        throw new Error("Invalid Manifest V3 file at extension/manifest.json");
      }

      mkdirSync(distDir, { recursive: true });
      copyFileSync(manifestSrc, manifestDest);
      copyFileSync(resolve(rootDir, "site/manrope-license.txt"), resolve(distDir, "theme/manrope-license.txt"));
      // Manual installation illustrations stay in the GitHub documentation.
      const setup = resolve(distDir, "setup");
      mkdirSync(setup, { recursive: true });
      for (const name of ["practice", "activate", "monitor", "match"]) {
        copyFileSync(resolve(rootDir, "docs/setup", name + ".png"), resolve(setup, name + ".png"));
      }
    },
  };
}

function buildContentScriptIifePlugin(): Plugin {
  return {
    name: "build-content-script-iife",
    async closeBundle() {
      for (const [entry, name] of [
        ["content/field-monitor", "content-field-monitor"],
        ["instrumentation/main", "page-monitor"],
      ] as const) {
        await viteBuild({
          configFile: false,
          root: extensionDir,
          logLevel: "silent",
          build: {
            outDir: distDir,
            emptyOutDir: false,
            sourcemap: false,
            lib: {
              entry: resolve(extensionDir, "src/" + entry + ".ts"),
              name: "PreSubmitSnifferFieldMonitor",
              formats: ["iife"],
              fileName: () => name + ".js",
            },
            rollupOptions: {
              output: {
                inlineDynamicImports: true,
              },
            },
          },
        });
      }
    },
  };
}

export default defineConfig({
  root: extensionDir,
  base: "./",
  plugins: [
    react(),
    tailwindcss(),
    copyManifestPlugin(),
    buildContentScriptIifePlugin(),
  ],
  build: {
    outDir: distDir,
    emptyOutDir: true,
    sourcemap: false,
    assetsInlineLimit: 0,
    rollupOptions: {
      input: {
        dashboard: resolve(extensionDir, "dashboard.html"),
        popup: resolve(extensionDir, "popup.html"),
        "service-worker": resolve(
          extensionDir,
          "src/background/service-worker.ts",
        ),
      },
      output: {
        entryFileNames: (chunkInfo) =>
          chunkInfo.name === "service-worker"
            ? "service-worker.js"
            : "assets/[name]-[hash].js",
        chunkFileNames: "assets/[name]-[hash].js",
        assetFileNames: asset => asset.names.some(name => /\.(svg|woff2)$/.test(name))
          ? "theme/[name][extname]"
          : "assets/[name]-[hash][extname]",
      },
    },
  },
});
