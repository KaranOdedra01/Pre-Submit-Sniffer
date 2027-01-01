# Pre-Submit Sniffer 1.4.1

**[Visit the live website](https://karanodedra01.github.io/Pre-Submit-Sniffer/)** · [Screenshots](https://karanodedra01.github.io/Pre-Submit-Sniffer/#screenshots) · [Installation guide](https://karanodedra01.github.io/Pre-Submit-Sniffer/#install)

A local-first Manifest V3 extension for Microsoft Edge and Google Chrome that helps you see when websites read sensitive form fields or attempt to send matching data before you intentionally submit a form. Page telemetry is best-effort and server delivery remains unverified.

<a href="https://microsoftedge.microsoft.com/addons/detail/presubmit-sniffer/agobegaphggjopgjplcmgoobbljkcblm"><img src="site/edge-add-ons.png" width="204" alt="Get Pre-Submit Sniffer from Microsoft Edge Add-ons"></a>

**[Download v1.4.1 for desktop Chrome (ZIP)](https://github.com/KaranOdedra01/Pre-Submit-Sniffer/releases/download/v1.4.1/Pre-Submit-Sniffer-1.4.1.zip)** · [SHA-256 checksum](https://github.com/KaranOdedra01/Pre-Submit-Sniffer/releases/download/v1.4.1/Pre-Submit-Sniffer-1.4.1.zip.sha256) · [GitHub release](https://github.com/KaranOdedra01/Pre-Submit-Sniffer/releases/tag/v1.4.1)

## New in 1.4.1

The ZIP now includes the project credit in English, Hindi and Gujarati. Look for **Karan Odedra** and **Vishal Nakum** at the bottom of the popup, dashboard and [picture guide](docs/setup-preview.png). This patch also refreshes the screenshots and installation instructions. Permissions, monitoring and data retention are unchanged from 1.4.0.

## Using the extension

The [popup](docs/setup/monitor.png) puts the current site, monitoring status and request coverage above the dashboard link. The [dashboard](docs/setup/dashboard.png) separates display controls from investigation tools. Dark mode is the default unless you previously chose light mode. Use the sun or moon to switch themes and **Aa** for larger text. The illustrated guide has a fixed dark theme.

The popup shows saved requests, matches and reported stops for the current site. Check the separate request coverage message before interpreting a zero. Open the dashboard to follow a match from the page to its destination. Expand **Checks by API** under **Request destinations** for a breakdown.

[Light theme](docs/dashboard-light.png) · [Design review and test evidence](docs/extension-design.md)

## Privacy and upgrading

- Read the monitoring notice before activating a tab or granting site access. Request text can contain messages and credentials. The monitor skips recognized password and one-time-code fields.
- Field activity and matches stay in the current browser session. Individual unmatched requests are discarded unless you enable diagnostics for that site under **Settings and history**. Counts describe saved activity.
- History expires on access after 24 hours by default, or sooner at session end. Seven days is an upper limit within one session. Site protection modes, rules and diagnostics reset on restart. Exports default to daily totals. Detailed files can identify sites and remain until deleted separately.
- **Export any reports you need before updating.** Reloading ends session history and resets site settings. When legacy data is found, monitoring pauses for review. Check browser site permissions before resuming. An individual site pause also becomes a global pause on restart. Site grants remain until removed.

See the [Edge privacy policy](https://karanodedra01.github.io/Pre-Submit-Sniffer/edge-privacy.html), [Chrome privacy policy](docs/privacy-policy.md), [release notes](docs/release-1.4.1.md) and [test results](docs/test-results.md).

If request checks stop, the popup lists affected APIs when available. Reload the page and activate monitoring again. In **Live activity**, expand a request to see where the page reported each match, including URL queries, request bodies and WebSocket messages. A Base64 label means the matcher decoded a string before comparing it. Browser evidence remains a separate metadata check. See the [coverage limits](docs/detection-limitations.md).

### Quick install

**Microsoft Edge**

Open [Pre-Submit Sniffer on Microsoft Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/presubmit-sniffer/agobegaphggjopgjplcmgoobbljkcblm) in desktop Edge. Check that the publisher is **Karan Odedra**, select **Get**, review the prompt and choose **Add extension**. Edge manages updates. No ZIP or Developer mode is needed.

Open **Extensions → Pre-Submit Sniffer → Playground**. Choose **Add sample email**, then **Simulate an early request**. This exercise uses sample data and needs no site access.

**Chrome (manual install)**

1. [Verify the download](docs/github-publishing.md#build-and-verify) and extract the ZIP to a folder you’ll keep. The release ZIP is ready to use without Node.js.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and select the extracted folder containing `manifest.json`.
4. Open Pre-Submit Sniffer on a website and choose **Activate on this tab** before typing.

This GitHub release has not been reviewed by the Chrome Web Store. Updates are manual. Replace the files in the same folder, click **Reload** on the extension card and refresh open sites. See the [illustrated installation steps](#how-to-install-in-chrome).

![Popup with example monitoring data](docs/popup.png)
![Investigation dashboard with synthetic data](docs/setup/dashboard.png)

## First use and troubleshooting

See the [Edge privacy policy](https://karanodedra01.github.io/Pre-Submit-Sniffer/edge-privacy.html), [Chrome privacy policy](docs/privacy-policy.md), [browser test scope](docs/compatibility.md) and [coverage limits](docs/detection-limitations.md).

Supported fields can include a trailing `webauthn` autocomplete hint. Passkeys remain outside the monitoring scope. See the [compatibility checks](docs/compatibility.md) for the distinction between public-page checks and controlled transmission tests.

The release pipeline checks for unexpected manifest fields and embedded content. CI also runs a [Windows and Linux archive comparison](docs/github-publishing.md).

The matcher recognizes Base64-encoded JSON strings as well as objects and arrays. Card comparisons accept digits grouped with spaces or hyphens. See the [coverage limits](docs/detection-limitations.md) and [synthetic results](docs/test-results.md).

The extension rechecks previously active documents after iframe navigation. Embedded frames still need permission for their own origins. If Chrome clears temporary access during navigation, reopen the popup and activate the tab again. Automated release checks use Playwright Chromium on Windows and Linux. Other browsers have not been certified.

1. Open **Guide** and try the simulated playground without granting site access. Use synthetic data.
2. On a regular website, open the extension before typing. **Not started** means you can choose **Activate on this tab**. For future visits, review the address pattern under **Settings and history** before choosing **Always monitor this site**. Sites on non-default ports require per-tab activation.
3. Look for **Monitoring Active** and check the request status separately. **Check tab status** refreshes the current tab without requesting permission. If the popup cannot reach the extension, use **Try again**.

If paused, check both the site and global settings. If authorized but unavailable, reload the website when convenient, reopen the popup and check again. Heavy traffic can cause omitted attempts. Retrying cannot reconstruct missing records. The request status describes the top frame and does not guarantee full coverage.

## Features

- **Protection decisions:** Select a website, then review its saved overrides in **Site settings**. Monitor leaves rules inactive. In Warn and Strict, a destination rule takes precedence for eligible matches. A warning applies to one call. The **Protection decisions** activity filter shows reported allows and stops, including when filtered by API or destination.
- **Request comparison:** Open a website report to compare the earlier and later halves of retained history. Use **Save report** to narrow the dates or export filtered activity. Compare attempts, before-submit matches, Chrome metadata and uninspected bodies. Website reports rank up to five destinations by before-submit matches. Export previews rank by saved attempts. Detailed JSON includes all destinations in scope. **Daily totals only** omits the comparison and addresses.

- **Field & script-read monitoring:** Records metadata (never raw field values or passwords) across inputs, textareas, selects, contenteditable elements, and open shadow roots, and flags the first `input.value` read within 15 seconds of an edit.
- **Outgoing request inspection:** Checks supported bodies and URL queries for `fetch`, `XMLHttpRequest` and `navigator.sendBeacon`. For `WebSocket.send`, only the outgoing message is checked. Supported formats include JSON, `FormData`, `URLSearchParams` and standard or URL-safe Base64 values.
- **Protection modes & per-destination rules:** Choose **Monitor** (observe only), **Warn** (prompt before sending), or **Strict** (cancel matching `fetch`, `XHR`, and `sendBeacon` calls before submit), with per-site and per-destination overrides.
- **Investigation dashboard & reports:** Review timelines, linked edits, risk priority labels, visual data flow maps, known tracker labels, weekly summaries, and JSON/PDF exports with **Daily totals only** selected by default.
- **Offline practice & languages:** Includes a built-in **Playground**, **Privacy lessons**, and full UI support in **English**, **हिन्दी**, and **ગુજરાતી**.
- **Optional browser observation:** Opt into the browser’s `webRequest` metadata to corroborate page reports without inspecting request bodies or headers.

## How to Install in Chrome

Follow these steps to load the extension locally (see the full [18-step illustrated guide](docs/setup.md) for download/extract and offline practice screenshots):

**1. Build or download the extension folder**
- **Compiled package** — Use the verified 1.4.1 ZIP from the release build, [check its SHA-256 digest](docs/github-publishing.md#build-and-verify) and extract it to a permanent folder.
- **Source checkout or GitHub Code → Download ZIP** — Extract first, install Node 22.18 or a newer 22.x release, open a terminal beside `package.json` and run `npm ci` followed by `npm run build`. Use `dist/`. The source `extension/` folder lacks compiled scripts.
- **Standalone GitHub bundle** — If you received a generated `GitHub-Upload-…` folder, use the built `extension/` inside it.

**2. Open `chrome://extensions` and enable Developer mode**
Type `chrome://extensions` in Chrome's address bar, press Enter, and turn on **Developer mode** at the top right.

![Enable Developer mode in Chrome](docs/setup/developer.png)

**3. Click Load unpacked**

![Click Load unpacked](docs/setup/unpacked.png)

**4. Select the built folder**
Choose the directory containing `manifest.json`, `popup.html` and `service-worker.js` together. Select **Select Folder**. If Chrome reports a missing script, verify that you built the source or extracted the inner release ZIP.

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

1. Open the demo in **Monitor** mode. Activate the tab before pasting `demo@example.invalid`. Leave **Send automatically before submit** checked. The page shows a numbered receipt from port 3001 before you press Submit.
2. Open the dashboard and inspect the fetch event. Compare the category, destination origin and submission timing with the page receipt. Only the test server can confirm receipt.
3. Clear the input, select **Strict**, then paste the synthetic address again. Check for a cancellation on the page and a corresponding event. The count at `http://127.0.0.1:3000/receipts` should stay unchanged. Keep other demo tabs idle while comparing.
4. Switch back to **Monitor**, clear the input, uncheck automatic sending and paste again. Press **Submit**. The response now comes from port 3000 and the early receipt count stays unchanged.
5. Clear the demo site's extension history and stop the local server with Ctrl+C. Its receipt counter lives only in memory.

## Reproduce the Build & Tests

Use Node 22.18 or a newer 22.x release and the committed `package-lock.json`.

```sh
npm ci
npm run lint
npm run typecheck
npm test
npm run build
npx playwright install chromium --no-shell
npm run test:browser
```

Use `npm run dev` for watch builds. After installing Chromium, run **`npm run release:check`** for lint, types, Vitest, production build, package regression tests and all browser suites against the extracted ZIP. Passing runs write the versioned ZIP and checksum under `release/`.

`npm run package:zip` builds a validated ZIP without running the test suites. `npm run package:github` generates a standalone `GitHub-Upload-<version>/` folder. See [GitHub distribution](docs/github-publishing.md) and [Chrome Web Store preparation](docs/web-store.md). Neither command publishes anything.

## Permissions & Documentation

- **Permissions:** `activeTab` (temporary tab access), `scripting` (local monitor injection), `storage` (session evidence and local preferences), optional per-origin HTTP/HTTPS host permissions, and optional `webRequest` (metadata correlation only). No analytics, remote code, or backend.
- **Documentation:** [Coverage & Limits](docs/detection-limitations.md) · [Setup Guide](docs/setup.md) · [Architecture](docs/architecture.md) · [Permissions](docs/permissions.md) · [Privacy Policy](docs/privacy-policy.md) · [Threat Model](docs/threat-model.md) · [Test Results](docs/test-results.md) · [GitHub Publishing](docs/github-publishing.md)

## License

[MIT](LICENSE)

---

Created and managed by **Karan Odedra** and **Vishal Nakum**.
