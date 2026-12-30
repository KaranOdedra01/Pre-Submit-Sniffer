# Permissions and injection

Version 1.4.0 keeps activeTab, scripting and storage. Browser observation and host access remain optional. Upgrading from 1.3.2 adds no permissions. Incognito is disabled in the manifest.

The popup checks the refreshed origin, access mode and active status before announcing that persistent monitoring is on. Removal feedback checks both the Chrome result and the refreshed authorized origins. In the dashboard, permission changes wait for Chrome and recheck the grant. **Recheck status** only inspects existing access and retries a missing listener when authorized.

0.21.0 adds optional `webRequest`. Required permissions and site access remain unchanged. The dashboard requests or removes this permission after a click and reads the grant from Chrome. The browser may require a full restart after the first grant. The grant does not establish that any request was visible.

The worker calls [storage.local.setAccessLevel](https://developer.chrome.com/docs/extensions/reference/api/storage) with TRUSTED_CONTEXTS at startup. Monitoring messages are rejected if that restriction cannot be applied. The isolated script obtains validated site preferences through the worker. A settings change sends a refresh notification without any storage values. The worker explicitly restricts session storage to trusted contexts too.

## Declared Manifest Permissions

In `extension/manifest.json`:

| Manifest Field | Current Value | Justification |
| --- | --- | --- |
| `manifest_version` | `3` | Required Manifest V3 platform target. |
| `permissions` | `["activeTab", "scripting", "storage"]` | **Minimal API set:** `activeTab` provides temporary user-initiated host access to the currently active tab without broad host access; `scripting` injects `content-field-monitor.js` on explicit activation and page-monitor.js for authorized documents and registers user-authorized persistent origin scripts; `storage` keeps display preferences, a retention limit and a review flag locally. Evidence, site rules, consent, readiness and diagnostics use session storage. |
| `optional_host_permissions` | `["http://*/*", "https://*/*"]` | **Explicit opt-in ceiling:** Allows `chrome.permissions.request({ origins: ["scheme://host/*"] })` for one user-approved default-port HTTP/HTTPS origin at a time, only after explicit user button click in the popup. |
| `host_permissions` | *(omitted)* | No automatic or blanket website access at install time; `<all_urls>` is never requested or accepted. |
| `optional_permissions` | `["webRequest"]` | Compare metadata from onBeforeRequest with a saved match. Chrome requires access to both the initiator and the destination. No headers, request body, blocking listener or DNR rules. |
| `content_scripts` | *(omitted)* | No static content scripts run automatically on pages. Scripts are only injected into explicitly authorized tabs/origins. |
| `externally_connectable` | *(omitted)* | Chrome excludes web pages by default but allows other extensions to attempt connections. This build registers no external messaging handlers. See [Chrome messaging defaults](https://developer.chrome.com/docs/extensions/reference/manifest/externally-connectable). |
| `web_accessible_resources` | *(omitted)* | No internal extension files are exposed to web pages. |

## Permissions NOT Requested

Pre-Submit Sniffer intentionally omits `tabs`, `webNavigation`, `history`, `cookies`, `webRequestBlocking` and `<all_urls>`.

- **`tabs`:** Omitted. Active-tab origin inspection during `ACTIVATE_TAB_MONITORING` and `GET_MONITORING_STATE` uses `activeTab` (for the active tab in `lastFocusedWindow`) plus optional per-origin host grants; unrelated tab URLs remain inaccessible.
- The extension does not read browser history or cookies. See Chrome's [optional permission model](https://developer.chrome.com/docs/extensions/reference/api/permissions) and [webRequest access requirements](https://developer.chrome.com/docs/extensions/reference/api/webRequest).

## Security & Authorization Invariants

1. **Explicit User Authorization Required:**
   - Temporary monitoring requires a popup user click (`ACTIVATE_TAB_MONITORING`), verifying both `tab.active === true` and membership in `tabs.query({ active: true, lastFocusedWindow: true })`.
   - Persistent monitoring requires `chrome.permissions.request` triggered by clicking **"Always monitor this origin"**. Service worker synchronization (`PermissionsManager`) treats `chrome.permissions.getAll()` as the sole authority and ignores any client-supplied origin lists.
   - Temporary authorizations live solely in `chrome.storage.session` bound to `(tabId, pageOrigin)` and are cleared on navigation, tab close, or browser session end.
   - Temporary grants apply to frame zero only. Each subframe needs a persistent grant for its own origin, even when it shares the parent origin. Chrome supplies the [sender document ID](https://developer.chrome.com/docs/extensions/reference/api/runtime#type-MessageSender). The worker uses [document-targeted messages](https://developer.chrome.com/docs/extensions/reference/api/tabs#method-sendMessage) to avoid stopping sibling frames. No additional manifest permission is required.

2. **Non-Default Port Restriction (`http://localhost:3000`, etc.):**
   - Chrome host-permission match patterns cannot scope grants to a non-default port. To prevent silently broadening a port-specific approval into host-wide access, persistent per-origin authorization rejects non-default ports explicitly (`supportsPersistentOriginMonitoring`). Temporary `activeTab` monitoring remains supported and enforces exact `scheme://host:port` matching on sender origins.

3. **URL Redaction & Privacy Guarantee:**
   - Only normalized `scheme://host[:port]` origins (`pageOrigin`) are stored or displayed; URL paths, queries, fragments, and embedded credentials are stripped immediately in memory.
   - Restricted schemes (`chrome:`, `about:`, `data:`, `file:`, etc.), Web Store domains (`chromewebstore.google.com`, `chrome.google.com`), opaque `"null"` origins, and Incognito tabs are unconditionally excluded from monitoring.
   - The isolated monitor records metadata only. Page-world matching transiently reads supported non-password fields.

4. **Privilege Separation & Fail-Closed Handshake:**
   - Management messages (`GET_MONITORING_STATE`, `ACTIVATE_TAB_MONITORING`, `SYNC_ORIGIN_PERMISSIONS`, `SET_GLOBAL_MONITORING`, `SET_ORIGIN_PAUSED`, `CLEAR_MONITORING_HISTORY`) accept only verified extension UI senders (`chrome-extension://<runtimeId>/...` including the dashboard tab).
   - Injected content scripts start inactive for popup reporting until `FIELD_MONITOR_READY` completes epoch-checked authorization (`addReadyTabIfAuthorized`). If `FIELD_MONITOR_READY` fails, rejects, or throws synchronously—or if `ContentMessageBridge` degrades/aborts—monitoring tears down locally and removes matching `readyTabs` state via `FIELD_MONITOR_STOPPED`.

## Platform references

[Content scripts](https://developer.chrome.com/docs/extensions/reference/manifest/content-scripts), [scripting](https://developer.chrome.com/docs/extensions/reference/api/scripting), [webRequest](https://developer.chrome.com/docs/extensions/reference/api/webRequest) and [declarativeNetRequest](https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest). Page-world cancellation is separate from declarative network rules.

The bundled toolbar icons and [Chrome action badge](https://developer.chrome.com/docs/extensions/reference/api/action) use the existing action. Display preferences use local storage. No notification or alarm access is requested.
