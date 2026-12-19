# Architecture (M1 — Field Monitoring)

This document describes the architecture currently implemented through **M1 (Field Monitoring)**. Network API instrumentation (M2), PII value correlation (M3), blocking/DNR rules (M4), and the investigation dashboard (M5) are **not** implemented yet.

## M1 Components

1. **Extension Manifest (`extension/manifest.json`)**
   - Manifest Version 3 targeting Chrome extensions with `popup.html` and ES module `service-worker.js`.
   - Declares minimal APIs: `activeTab`, `scripting`, `storage`, and `optional_host_permissions` (`http://*/*`, `https://*/*`).
   - Declares no static `content_scripts` and no `host_permissions` or `<all_urls>`.

2. **Popup UI (`extension/src/popup/`)**
   - `App.tsx` and `popup-client.ts` provide explicit user controls: current origin and monitoring status (`Monitoring Active`, `Monitoring Paused`, `Monitoring Unavailable`), temporary tab activation (`ACTIVATE_TAB_MONITORING`), explicit per-origin persistent grant/revoke (`chrome.permissions.request`/`remove` + `SYNC_ORIGIN_PERMISSIONS`), global and per-origin pause/resume, metadata counts (`originEventCount`, `totalEventCount`, `droppedEventCount`, latest control/event category), and confirmed history deletion (`origin` or `all`).
   - Displays only normalized origins and synthetic categories/counts; never displays field values, passwords, page text, or raw HTML IDs/names.
   - Confirms temporary activation via `chrome.storage.onChanged` (session storage key `pss_m1_session_v1`) plus bounded polling (`10 × 100ms`), withholding `"Temporary tab monitoring activated."` until `status === "active"` is confirmed.

3. **Background Service Worker & Lifecycle (`extension/src/background/`)**
   - `service-worker.ts`: Registers `runtime.onMessage`, `runtime.onInstalled`, `permissions.onAdded`, `permissions.onRemoved`, `tabs.onRemoved`, and `tabs.onUpdated` synchronously at startup using a shared `MonitoringServiceDeps` singleton per worker lifetime (rehydrating durable state from Chrome storage on cold restarts).
   - Enforces privilege separation: `GET_MONITORING_STATE`, `SET_GLOBAL_MONITORING`, `SET_ORIGIN_PAUSED`, `CLEAR_MONITORING_HISTORY`, `ACTIVATE_TAB_MONITORING`, and `SYNC_ORIGIN_PERMISSIONS` accept only verified extension UI senders (`isExtensionUiSender`). Content scripts may only send `FIELD_MONITOR_READY`, `FIELD_MONITOR_STOPPED`, `RECORD_FIELD_INTERACTIONS`, and `RECORD_MONITORING_LIMITATION`.
   - `permissions.ts`: Derives single-origin default-port grants from `chrome.permissions.getAll()`, serializes grant/revoke synchronization in a promise queue, rejects non-default ports for persistent permissions (preserving temporary `activeTab` monitoring), and computes `MonitoringStatus` requiring confirmed per-tab script readiness.
   - `script-registry.ts`: Injects `content-field-monitor.js` (top frame only for `activeTab`; `allFrames: true` for persistent origin recovery/unpause) and manages dynamic registration `pss-field-monitor` via `chrome.scripting`.

4. **Isolated-World Field Monitor (`extension/src/content/`)**
   - Bundled separately by Vite (`vite.config.ts`) as a standalone classic IIFE (`dist/content-field-monitor.js`) with no runtime chunk imports.
   - `field-monitor.ts`: Attaches capture-phase `focusin`, `focusout`, `input`, `change`, and `submit` listeners on `document` and discovered open `ShadowRoot`s. Classifies supported controls (`input`, `textarea`, `select`, `contenteditable`, `form`), assigns sequential `WeakMap`-backed synthetic IDs (`f_1`, `f_2`, ...), inspects `autocomplete` transiently in memory via an allowlist map without retaining raw values, and sends `FIELD_MONITOR_READY` (tearing down fail-closed if the handshake fails, rejects, returns `INVALID_REQUEST`, or throws synchronously).
   - `dom-observer.ts`: Uses `MutationObserver` (`childList`, `subtree`) on `:root` and open `ShadowRoot`s plus `composedPath()` discovery on composed events to support dynamically inserted controls and nested open Shadow DOM without monkey-patching closed Shadow DOM or reading values.
   - `message-bridge.ts`: Maintains an immutable in-flight batch plus bounded `200`-event unsent queue (`50` max per batch), retries transient delivery failures up to 3 times with backoff, emits idempotent `RECORD_MONITORING_LIMITATION` overflow reports (`event_queue_overflow`), performs best-effort `250ms` `pagehide` flushing, and notifies `FIELD_MONITOR_STOPPED` when local monitoring stops after degradation or `INVALID_REQUEST` rejection.

5. **Security, Validation & Storage (`extension/src/security/`, `extension/src/shared/`, `extension/src/storage/`)**
   - `redaction.ts` & `field-event-normalizer.ts`: Strip URL credentials, paths, query strings, and fragments to normalized `scheme://host[:port]` origins; derive `tabId`, `frameId`, and `pageOrigin` strictly from Chrome `sender` metadata; reject incognito tabs, opaque `"null"` origins, subframe `tab.url` fallbacks, and excessive future timestamp skew (`60s`).
   - `validation.ts`: Strict allowlist runtime guards (`hasOnlyAllowedKeys`) validating every runtime request, response, `FieldEvent`, persisted state (including legacy WS1/WS2 migration), and session state.
   - `monitoring-store.ts` (`chrome.storage.local`, key `pss_m1_state_v1`): Serialized write queue enforcing a `500`-event FIFO limit, `24`-hour TTL retention, `eventId` deduplication, idempotent server-timestamped `limitationId` deduplication (`500` capacity / `5`-minute retry TTL), and static non-leaking error messages.
   - `session-store.ts` (`chrome.storage.session`, key `pss_m1_session_v1`): Tracks ephemeral `(tabId, pageOrigin)` authorizations (`activeTabs`), confirmed active monitors (`readyTabs`), and cleanup epochs (`tabCleanupEpoch` / `globalClearEpoch`) to block stale `FIELD_MONITOR_READY` races after navigation or tab closure.

## Trust Boundaries & Data Flow

```text
[Page Isolated World] --(metadata only: synthetic fieldId, category, hint, eventId, seq, ts)--> [Service Worker]
       (no values, no page text, no cookies, no raw ids/names, no URL paths/queries)                    |
                                                                                                         v
[Extension Popup UI] <---(summary / counts / normalized origin via extension UI sender)---> [chrome.storage.local & session]
```

- **Untrusted Page DOM -> Isolated Content Script:** The content script reads only element metadata (`tagName`, `type`, `multiple`, `contenteditable`, allowlisted `autocomplete` tokens) and never accesses `.value`, `textContent`, `innerText`, `innerHTML`, cookies, or Web Storage.
- **Content Script -> Service Worker:** Payloads are validated as `unknown`; `tabId`, `frameId`, and `pageOrigin` come solely from Chrome's `MessageSender` and are checked against authorization and pause state before persistence. `FIELD_MONITOR_STOPPED` may only clear readiness for the sender's matching `(tabId, pageOrigin)`.
- **Service Worker <-> Popup:** Control operations reject content-script senders (`isExtensionUiSender`), require active-tab validation in `lastFocusedWindow` for `ACTIVATE_TAB_MONITORING`, and never expose unredacted URLs or raw event data.
