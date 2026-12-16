# Pre-Submit Sniffer

> *Your data shouldn't leave before you say so.*

Local-first Chrome Manifest V3 extension foundation built to investigate when websites access sensitive form fields and attempt to transmit matching data before an explicit user submission.

## Current Milestone Status: M0 — Foundation

Only **M0 (Foundation)** is currently implemented:

- Manifest V3 extension shell (`extension/manifest.json`)
- React + TypeScript + Tailwind CSS popup (`extension/popup.html`, `extension/src/popup/`)
- Minimal MV3 module service worker (`extension/src/background/service-worker.ts`)
- Runtime message contract and validation (`extension/src/shared/`)
- Strict TypeScript, ESLint, Vitest, and Vite production build setup

**Not yet implemented (planned in M1–M6):** field monitoring, MAIN-world network instrumentation (`fetch`, XHR, `sendBeacon`, WebSocket), PII detection/correlation, blocking/DNR rules, IndexedDB storage, and the investigation dashboard.

## Permissions (M0)

`extension/manifest.json` currently declares:

- `"permissions": []` (no special Chrome permissions)
- No `host_permissions`
- No `content_scripts`

Communication between the popup and service worker uses `chrome.runtime.sendMessage`, which requires no additional manifest permissions. Future milestones will request only the minimum permissions required for each verified capability. See [docs/permissions.md](docs/permissions.md) and [docs/architecture.md](docs/architecture.md) for details.

## Local Development

### Prerequisites

- Node.js 22+ and npm
- Google Chrome (for loading the unpacked extension)

### Commands

```bash
npm install
npm run lint
npm run typecheck
npm test
npm run build
```

### Load the Unpacked Extension in Chrome

1. Run `npm run build` to generate the extension bundle in `dist/`.
2. Open `chrome://extensions` in Google Chrome.
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the `dist/` directory inside this repository.
5. Pin or click **Pre-Submit Sniffer** in the Chrome toolbar to open the popup and confirm the service worker status displays **Connected**.

## Repository Structure (M0)

```text
.
├── AGENTS.md
├── README.md
├── docs/
│   ├── architecture.md
│   └── permissions.md
├── extension/
│   ├── manifest.json
│   ├── popup.html
│   └── src/
│       ├── background/service-worker.ts
│       ├── popup/
│       └── shared/
├── tests/
├── eslint.config.js
├── package.json
├── tsconfig.json
├── vite.config.ts
└── vitest.config.ts
```
