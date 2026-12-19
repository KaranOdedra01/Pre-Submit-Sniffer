# Permissions & Security Posture (M1 — Field Monitoring)

This document records the Chrome Manifest V3 permissions and security boundaries currently implemented in **M1 (Field Monitoring)**. Every permission below is tied strictly to verified M1 behavior.

## Declared Manifest Permissions

In `extension/manifest.json`:

| Manifest Field | Current Value (M1) | Justification |
| --- | --- | --- |
| `manifest_version` | `3` | Required Manifest V3 platform target. |
| `permissions` | `["activeTab", "scripting", "storage"]` | **Minimal API set:** `activeTab` provides temporary user-initiated host access to the currently active tab without broad host access; `scripting` injects `content-field-monitor.js` on explicit activation and registers user-authorized persistent origin scripts; `storage` persists M1 settings/metadata events (`chrome.storage.local`) and ephemeral tab/readiness state (`chrome.storage.session`). |
| `optional_host_permissions` | `["http://*/*", "https://*/*"]` | **Explicit opt-in ceiling:** Allows `chrome.permissions.request({ origins: ["scheme://host/*"] })` for one user-approved default-port HTTP/HTTPS origin at a time, only after explicit user button click in the popup. |
| `host_permissions` | *(omitted)* | No automatic or blanket website access at install time; `<all_urls>` is never requested or accepted. |
| `optional_permissions` | *(omitted)* | No optional API permissions beyond per-origin host grants are used. |
| `content_scripts` | *(omitted)* | No static content scripts run automatically on pages. Scripts are only injected into explicitly authorized tabs/origins. |
| `externally_connectable` | *(omitted)* | External web pages and other extensions cannot connect to or message the extension. |
| `web_accessible_resources` | *(omitted)* | No internal extension files are exposed to web pages. |

## Permissions NOT Requested

Pre-Submit Sniffer M1 intentionally omits `tabs`, `webNavigation`, `history`, `cookies`, `webRequest`, and `<all_urls>`:

- **`tabs`:** Omitted. Active-tab origin inspection during `ACTIVATE_TAB_MONITORING` and `GET_MONITORING_STATE` uses `activeTab` (for the active tab in `lastFocusedWindow`) plus optional per-origin host grants; unrelated tab URLs remain inaccessible.
- **`history` / `cookies` / `webRequest`:** Omitted. M1 does not inspect browsing history, cookies, or network traffic.

## Security & Authorization Invariants

1. **Explicit User Authorization Required:**
   - Temporary monitoring requires a popup user click (`ACTIVATE_TAB_MONITORING`), verifying both `tab.active === true` and membership in `tabs.query({ active: true, lastFocusedWindow: true })`.
   - Persistent monitoring requires `chrome.permissions.request` triggered by clicking **"Always monitor this origin"**. Service worker synchronization (`PermissionsManager`) treats `chrome.permissions.getAll()` as the sole authority and ignores any client-supplied origin lists.
   - Temporary authorizations live solely in `chrome.storage.session` bound to `(tabId, pageOrigin)` and are cleared on navigation, tab close, or browser session end.

2. **Non-Default Port Restriction (`http://localhost:3000`, etc.):**
   - Chrome host-permission match patterns cannot scope grants to a non-default port. To prevent silently broadening a port-specific approval into host-wide access, persistent per-origin authorization rejects non-default ports explicitly (`supportsPersistentOriginMonitoring`). Temporary `activeTab` monitoring remains supported and enforces exact `scheme://host:port` matching on sender origins.

3. **URL Redaction & Privacy Guarantee:**
   - Only normalized `scheme://host[:port]` origins (`pageOrigin`) are stored or displayed; URL paths, queries, fragments, and embedded credentials are stripped immediately in memory.
   - Restricted schemes (`chrome:`, `about:`, `data:`, `file:`, etc.), Web Store domains (`chromewebstore.google.com`, `chrome.google.com`), opaque `"null"` origins, and Incognito tabs are unconditionally excluded from monitoring.
   - No `.value`, password text, `textContent`, `innerText`, `innerHTML`, cookies, or raw HTML `id`/`name`/`label` strings are read, logged, or persisted.

4. **Privilege Separation & Fail-Closed Handshake:**
   - Management messages (`GET_MONITORING_STATE`, `ACTIVATE_TAB_MONITORING`, `SYNC_ORIGIN_PERMISSIONS`, `SET_GLOBAL_MONITORING`, `SET_ORIGIN_PAUSED`, `CLEAR_MONITORING_HISTORY`) accept only verified extension UI senders (`chrome-extension://<runtimeId>/...` without a web tab context).
   - Injected content scripts start inactive for popup reporting until `FIELD_MONITOR_READY` completes epoch-checked authorization (`addReadyTabIfAuthorized`). If `FIELD_MONITOR_READY` fails, rejects, or throws synchronously—or if `ContentMessageBridge` degrades/aborts—monitoring tears down locally and removes matching `readyTabs` state via `FIELD_MONITOR_STOPPED`.
