# Pre-Submit Sniffer 0.26.0

A local-first Chrome Manifest V3 extension that helps you inspect when websites access sensitive form fields or attempt to send matching data before you submit. Page telemetry is best-effort and server delivery remains unverified.

![Popup with example monitoring data](docs/popup.png)
![Investigation dashboard with synthetic data](docs/dashboard.png)

## Features

- **Field & script-read monitoring:** Tracks interaction metadata (never raw values or passwords) across inputs, textareas, selects, contenteditable elements, and open shadow roots, plus first `input.value` reads within 15 seconds.
- **Outgoing request inspection:** Monitors `fetch`, `XMLHttpRequest`, `navigator.sendBeacon`, and outgoing `WebSocket.send` payloads and URL query parameters, including JSON, `FormData`, `URLSearchParams`, and Base64-encoded values.
- **Protection modes & per-destination rules:** Run in **Monitor** (observe only), **Warn** (prompt first), or **Strict** (cancel matching `fetch`, `XHR`, and `sendBeacon` calls before submit), with per-site and per-destination overrides.
- **Investigation dashboard & exports:** Inspect timelines, linked edits, risk priority indicators, data flow maps, known tracker labels, weekly summaries, and sanitized JSON/PDF reports (with a **Daily totals only** option).
- **Offline learning & localization:** Includes an offline **Playground**, **Privacy lessons**, and full UI support in **English**, **हिन्दी**, and **ગુજરાતી**.
- **Optional browser observation:** Opt into Chrome's `webRequest` metadata to corroborate page reports without reading bodies or headers.

## Quick Install & Try

See the [illustrated setup guide](docs/setup.md) (or open **Guide → Setup in pictures** inside the extension).

1. Build the extension (`npm run build`) or download a release folder.
2. Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select `dist/` (or the extracted release folder containing `manifest.json`).
3. On any `http://` or `https://` page, click the extension icon and choose **Activate on this tab** (or grant persistent access for that site).
4. Start in **Monitor** mode and open the **Dashboard** to review activity, rules, and reports.

To test against a local loopback server (`http://127.0.0.1:3000`, using only `demo@example.invalid`), run `npm run demo`.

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

Run `npm run package:github` to generate a standalone `GitHub-Upload-<version>/` bundle.

## Permissions & Documentation

- **Permissions:** `activeTab` (temporary tab access), `scripting` (local monitor injection), `storage` (local bounded metadata & settings), optional per-origin HTTP/HTTPS host permissions, and optional `webRequest` (metadata correlation only). No analytics, remote code, or backend.
- **Docs:** [Coverage & Limits](docs/detection-limitations.md) · [Architecture](docs/architecture.md) · [Permissions](docs/permissions.md) · [Privacy Policy](docs/privacy-policy.md) · [Threat Model](docs/threat-model.md) · [Test Results](docs/test-results.md) · [GitHub Publishing](docs/github-publishing.md)

## License

[MIT](LICENSE)
