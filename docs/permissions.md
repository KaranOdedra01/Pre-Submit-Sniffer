# Permissions & Security Posture (M0 Foundation)

This document records the Chrome extension permissions and security posture currently present in **M0 (Foundation)**. It reflects only implemented and verified behavior.

## Declared Manifest Permissions

In `extension/manifest.json`:

| Manifest Field | Current Value (M0) | Justification |
| --- | --- | --- |
| `manifest_version` | `3` | Required Manifest V3 platform target. |
| `permissions` | `[]` | No special Chrome extension API permissions are needed in M0. Internal popup-to-service-worker messaging uses `chrome.runtime.sendMessage`, which requires no additional manifest permission. |
| `host_permissions` | *(omitted)* | M0 does not access, inject into, or monitor any websites. |
| `optional_permissions` | *(omitted)* | No optional permissions are needed yet. |
| `content_scripts` | *(omitted)* | No page scripts are injected in M0. |
| `externally_connectable` | *(omitted)* | External websites and other extensions are not permitted to send messages directly to the extension. |
| `web_accessible_resources` | *(omitted)* | No extension assets are exposed to web pages. |

## Security Posture in M0

- **No network calls or remote code:** All popup and service worker assets are bundled locally by Vite into `dist/`. No external scripts, analytics, backends, or API keys are included.
- **No browsing history or PII access:** M0 has no tab, webRequest, DOM, or storage access and collects no user, form, or page data.
- **Message boundary validation:**
  - The service worker (`extension/src/background/service-worker.ts`) verifies `sender.id === runtime.id` before processing any message and narrows incoming payloads from `unknown` using `isExtensionRuntimeRequest`.
  - The popup (`extension/src/popup/App.tsx`) narrows responses from `unknown` using `isExtensionRuntimeResponse` and fails calmly when the service worker is unreachable or returns an invalid payload.
- **Strict typing:** `tsconfig.json` enables `strict` and related flags (`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`), and ESLint disallows `any`.

## Future Milestone Policy

Permissions required for M1–M6 (such as `storage`, user-approved site access, or supported network/DNR APIs) will only be added in their respective milestones with documented justification, minimal scope, and explicit review.
