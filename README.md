# Pre-Submit Sniffer 0.29.0

A local-first Chrome Manifest V3 extension that helps you see when websites read sensitive form fields or attempt to send matching data before you intentionally submit a form. Page telemetry is best-effort and server delivery remains unverified.

![Popup with example monitoring data](docs/popup.png)
![Investigation dashboard with synthetic data](docs/dashboard.png)

## First use and troubleshooting

1. Open **Guide** and try the simulated playground without granting site access. Use synthetic data.
2. On a regular website, open the extension before typing. **Not started** means you can choose **Activate on this tab**. For future visits, review the address pattern under **Settings and history** before choosing **Always monitor this site**. Sites on non-default ports require per-tab activation.
3. Look for **Monitoring Active** and check the request status separately. **Check tab status** refreshes the current tab without requesting permission. If the popup cannot reach the extension, use **Try again**.

If paused, check both the site and global settings. If authorized but unavailable, reload the website when convenient, reopen the popup and check again. Heavy traffic can cause omitted attempts. Retrying cannot reconstruct missing records. The request status describes the top frame and does not guarantee full coverage.

## Features

- **Protection decisions:** Select a website, then review its saved overrides in **Site settings**. Monitor leaves rules inactive. In Warn and Strict, a destination rule takes precedence for eligible matches. A warning applies to one call. The **Protection decisions** activity filter shows reported allows and stops, including when filtered by API or destination.
- **Request comparison:** Open a website report to compare the earlier and later halves of retained history. Use **Save report** to narrow the dates or export filtered activity. Compare attempts, before-submit matches, Chrome metadata and uninspected bodies. Website reports rank up to five destinations by before-submit matches. Export previews rank by saved attempts. Standard JSON includes all destinations in scope. **Daily totals only** omits the comparison and addresses.

- **Field & script-read monitoring:** Records metadata (never raw field values or passwords) across inputs, textareas, selects, contenteditable elements, and open shadow roots, and flags the first `input.value` read within 15 seconds of an edit.
- **Outgoing request inspection:** Monitors `fetch`, `XMLHttpRequest`, `navigator.sendBeacon`, and outgoing `WebSocket.send` payloads and URL query parameters—including JSON, `FormData`, `URLSearchParams`, and standard/URL-safe Base64 values.
- **Protection modes & per-destination rules:** Choose **Monitor** (observe only), **Warn** (prompt before sending), or **Strict** (cancel matching `fetch`, `XHR`, and `sendBeacon` calls before submit), with per-site and per-destination overrides.
- **Investigation dashboard & reports:** Review timelines, linked edits, risk priority labels, visual data flow maps, known tracker labels, weekly summaries, and sanitized JSON/PDF exports (including a **Daily totals only** option).
- **Offline practice & languages:** Includes a built-in **Playground**, **Privacy lessons**, and full UI support in **English**, **हिन्दी**, and **ગુજરાતી**.
- **Optional browser observation:** Opt into Chrome's `webRequest` metadata to corroborate page reports without inspecting request bodies or headers.

## How to Install in Chrome

Follow these steps to load the extension locally (see the full [18-step illustrated guide](docs/setup.md) for download/extract and offline practice screenshots):

**1. Build or download the extension folder**
- From source: run `npm install && npm run build` to generate the `dist/` folder.
- From a release ZIP: extract the ZIP to a permanent folder on your computer.

**2. Open `chrome://extensions` and enable Developer mode**
Type `chrome://extensions` in Chrome's address bar, press Enter, and turn on **Developer mode** at the top right.

![Enable Developer mode in Chrome](docs/setup/developer.png)

**3. Click Load unpacked**

![Click Load unpacked](docs/setup/unpacked.png)

**4. Select the built folder (`dist/` or `extension/`)**
Choose the folder that contains `manifest.json` directly and click **Select Folder**.

![Select folder containing manifest.json](docs/setup/manifest.jpg)

**5. Verify & pin the extension**
Confirm **Pre-Submit Sniffer** is enabled, open **Details**, and turn on **Pin to toolbar** so the purple shield icon stays visible.

![Extension installed in Chrome](docs/setup/installed.png)
![Pin to toolbar](docs/setup/pin.png)

**6. Activate on a website**
Open any `http://` or `https://` page, click the purple shield icon, and click **Activate on this tab** (or grant persistent access for that site). Start in **Monitor** mode and click **Open dashboard** to inspect activity.

![Activate on this tab](docs/setup/activate.png)
![Monitoring active in popup](docs/setup/monitor.png)

## Local Demo

Run a safe loopback test server (using only `demo@example.invalid` on `http://127.0.0.1:3000`):

```sh
npm run demo
```

Activate monitoring on the demo page, paste `demo@example.invalid`, and test **Monitor** vs **Strict** mode in the popup or dashboard.

## Reproduce the Build & Tests

Requires Node 22 and the committed `package-lock.json`.

```sh
npm ci
npm run lint
npm run typecheck
npm test
npm run build
npx playwright install chromium --no-shell
npm run test:browser
```

Use `npm run dev` for watch builds, or `npm run package:github` to generate a standalone `GitHub-Upload-<version>/` bundle.

## Permissions & Documentation

- **Permissions:** `activeTab` (temporary tab access), `scripting` (local monitor injection), `storage` (local bounded metadata & settings), optional per-origin HTTP/HTTPS host permissions, and optional `webRequest` (metadata correlation only). No analytics, remote code, or backend.
- **Documentation:** [Coverage & Limits](docs/detection-limitations.md) · [Setup Guide](docs/setup.md) · [Architecture](docs/architecture.md) · [Permissions](docs/permissions.md) · [Privacy Policy](docs/privacy-policy.md) · [Threat Model](docs/threat-model.md) · [Test Results](docs/test-results.md) · [GitHub Publishing](docs/github-publishing.md)

## License

[MIT](LICENSE)
