# Detection Scope & Limitations (M1 — Field Monitoring)

Pre-Submit Sniffer **M1** is intentionally scoped to **local-only form field interaction metadata**. It never inspects network traffic, never reads entered field values, and never blocks website requests.

## Capability & Coverage Matrix (M1)

| Surface / Feature | Status in M1 | Implementation & Scope Details |
| --- | --- | --- |
| `<input>` controls | **Supported** | Covers `text`, `password`, `email`, `tel`, `number`, `search`, `url`, `date`, `datetime-local`, `month`, `week`, `time`, `checkbox`, `radio`, `file`, and unrecognized input types mapped to `other`. Excludes `hidden`, `button`, `submit`, `reset`, and `image`. |
| `<textarea>`, `<select>`, `[contenteditable]` | **Supported** | Detects interaction events (`focus`, `input`, `change`, `blur`) using capture-phase delegation (`useCapture: true`). `select` distinguishes `select-one` vs `select-multiple`; `contenteditable` walks up to the host (respecting `contenteditable="false"`). |
| `<form>` submit events | **Supported** | Emits one form-level `submit` event (`controlKind: "form"`, `fieldType: "form"`) per DOM `Event` instance (`WeakSet<Event>` deduplication). Does not enumerate fields or values on submit. |
| Dynamic DOM insertions | **Supported** | Covered by capture-phase listeners on `document` / discovered open `ShadowRoot`s plus `MutationObserver` (`childList`, `subtree`) for dynamic light-DOM controls and newly inserted open Shadow DOM hosts. |
| Open Shadow DOM (`mode: "open"`) | **Supported (with pre-focus non-composed caveat)** | Recursively observes existing open `ShadowRoot`s on load and in `MutationObserver` `addedNodes`, marks `inShadowDom: true`, and discovers post-load `attachShadow({ mode: "open" })` hosts dynamically via `event.composedPath()` on composed events (`focusin`, `input`, `focusout`). Non-composed `change`/`submit` events dispatched *before* the first composed interaction on a post-load attached open shadow root cannot cross the shadow boundary without monkey-patching (`attachShadow` is intentionally not monkey-patched). |
| Closed Shadow DOM (`mode: "closed"`) | **Unsupported (intentional)** | Chrome/DOM encapsulates closed shadow roots from extension isolated worlds without prototype tampering. Controls inside closed shadow roots are never observed. |
| Same-origin & cross-origin `<iframe>` | **Conditional** | **Temporary `activeTab` mode** injects top frame only (`frameIds: [0]`). **Persistent per-origin mode** registers `allFrames: true`, covering frames whose origin matches an explicitly granted persistent permission (`sender.tab.url` fallback is blocked for subframes). Subframes on other ungranted origins remain unobserved (`sender.origin === "null"` sandboxed frames are rejected). |
| `autocomplete` sensitivity hints | **Memory-only allowlist** | Inspects the `autocomplete` attribute transiently in memory via `AUTOCOMPLETE_HINT_MAP` (`password`, `email`, `tel`, `card_like`, `text_or_other`, `unknown`). Unknown or stripped section/shipping/billing tokens map to `"unknown"`; raw attribute strings are never emitted, logged, or stored. `input[type="password"]` always maps to `"password"`. |
| Entered field values & page text | **Never read (by design)** | The extension never reads `.value`, `selectedOptions` labels, `textContent`, `innerText`, `innerHTML`, clipboard data, cookies, or web storage. |
| Network APIs (`fetch`, XHR, `sendBeacon`, `WebSocket`) | **Not implemented in M1** | Planned for **M2**. M1 cannot observe whether a page script reads or transmits form data. |
| PII value matching & correlation | **Not implemented in M1** | Planned for **M3**. |
| Request blocking / warning / DNR | **Not implemented in M1** | Planned for **M4**. M1 is observation-only and never cancels requests or claims site safety. |

## Persistence, Queueing, and Delivery Limits

- **Queue & batching (`message-bridge.ts`):** Buffers up to `200` interactions (`CONTENT_QUEUE_MAX_SIZE`) in memory and transmits batches of up to `50` (`MONITORING_BATCH_MAX_SIZE`) with `150ms` micro-batching (flushing immediately on `blur`, `change`, and `submit`).
- **Queue overflow accountability:** If the `200`-event buffer saturates while in-flight batches are pinned immutable, older unsent queued events are shed and reported via idempotent `RECORD_MONITORING_LIMITATION` (`event_queue_overflow`) updates (`droppedEventCount` + server-timestamped `recordedLimitations` deduplicated up to `500` active entries over `5` minutes).
- **Retry exhaustion & self-teardown:** Transient batch/limitation failures retry up to `3` times (`200ms`, `600ms`, `1500ms` backoff). After 3 failures or `INVALID_REQUEST` / context invalidation, monitoring degrades/stops locally (`teardown()`) and sends a best-effort `FIELD_MONITOR_STOPPED` notification so `readyTabs` does not remain stale.
- **Page unload (`pagehide`):** Performs best-effort sequential flushing within a `250ms` deadline (`25ms` minimum per remaining batch/limitation). Delivery during abrupt tab termination or navigation is **best-effort, not guaranteed**.
- **Local storage bounds (`chrome.storage.local`):** Retains up to `500` `FieldEvent` entries FIFO (`MONITORING_MAX_EVENTS`) and prunes entries older than `24` hours (`MONITORING_DEFAULT_RETENTION_MS`) or exceeding `+60s` future clock skew (`MONITORING_MAX_FUTURE_SKEW_MS`).
- **Incognito windows:** Disabled unconditionally in M1.
