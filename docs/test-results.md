# M1 Test & Verification Results

This document records the automated checks and live Chrome verification results observed for **M1 (Field Monitoring)**.

## Environment

- **Platform:** Windows (Vitest v4.1.12 with JSDOM for unit/DOM/React tests, ESLint, TypeScript `tsc --noEmit`, Vite v7.3.8 MV3 production build)
- **Target Browser (live manual tests):** Google Chrome loading unpacked `dist/` (`manifest_version: 3`) against local synthetic test fixtures (`test-sites/`)

## Automated Verification Suite

All four automated gates passed cleanly on the finalized M1 working tree:

| Gate | Command | Scope / Outcome |
| --- | --- | --- |
| Lint | `npm run lint` (`eslint .`) | Passed (exit `0`, 0 errors/warnings) |
| Typecheck | `npm run typecheck` (`tsc --noEmit`) | Passed (exit `0`, strict TypeScript checks) |
| Automated Tests | `npm test` (`vitest run`) | **9 test files passed, 71 tests passed** |
| Production Build | `npm run build` (`vite build`) | Passed; bundles `dist/manifest.json`, `dist/popup.html`, `dist/service-worker.js`, standalone IIFE `dist/content-field-monitor.js`, and assets |

### Vitest Breakdown (`71 / 71` passed)

| Test File | Tests | Key Coverage |
| --- | --- | --- |
| `tests/manifest.test.ts` | 3 | MV3 structure, minimal permissions (`activeTab`, `scripting`, `storage`), `optional_host_permissions` HTTP/HTTPS ceiling, absence of `<all_urls>` / `tabs` / static `host_permissions` / `content_scripts` |
| `tests/redaction.test.ts` | 5 | Origin normalization (credentials, paths, queries, fragments stripped), restricted schemes, opaque `"null"` rejection, non-default port rejection for match patterns, synthetic `f_<n>` ID validation |
| `tests/field-contracts.test.ts` | 6 | Allowlist key guards across interactions, `FieldEvent`, runtime requests/responses (`FIELD_MONITOR_READY`, `FIELD_MONITOR_STOPPED`, `RECORD_MONITORING_LIMITATION`, `ACTIVATE_TAB_MONITORING`, `SYNC_ORIGIN_PERMISSIONS`), legacy migration schemas |
| `tests/permissions.test.ts` | 11 | Chrome permission authority synchronization, race-safe `PermissionsManager` queue, non-default port rejection, SPA vs cross-origin `tabs.onUpdated` cleanup, monitoring status resolution |
| `tests/monitoring-store.test.ts` | 13 | 500-event FIFO eviction, 24-hour TTL pruning, future skew rejection, `eventId` deduplication, idempotent server-timestamped limitation deduplication (including lost-ack and 500-capacity safety), write failure queue recovery, origin/global clear, end-to-end privacy serialization proof |
| `tests/field-monitor.test.ts` | 13 | Zero `.value`/`textContent`/`innerText`/`innerHTML`/`cookie`/`localStorage` getter traps, `autocomplete` memory-only allowlist, nested open Shadow DOM + closed Shadow DOM exclusion, post-init dynamic `f_1` + `f_2` insertion & end-to-end store persistence, `FIELD_MONITOR_READY` failure & sync-throw teardown, `FIELD_MONITOR_STOPPED` on degradation/abort, `250ms` `pagehide` multi-batch flushing, immutable in-flight batches |
| `tests/script-registry.test.ts` | 6 | `executeScript` top-frame vs `allFrames`, dynamic registration lifecycle, epoch-checked `addReadyTabIfAuthorized` race protection against close/navigation, `permissions.onRemoved` revocation + `STOP_FIELD_MONITORING`, origin-scoped `FIELD_MONITOR_STOPPED` cleanup |
| `tests/messages.test.ts` | 7 | Extension UI vs content-script sender privilege separation, inactive-tab activation rejection, origin-bound `activeTab` enforcement, permission race convergence, cold-restart storage recovery, singleton lifecycle |
| `tests/popup.test.tsx` | 7 | Popup status rendering, temporary activation, delayed readiness via `chrome.storage.onChanged` & bounded polling (never falsely showing active feedback while unavailable), explicit persistent grant/denial/revocation, non-default port limits, pause/resume, confirmed delete, Incognito & worker error states |

## Controlled Synthetic Test Sites & Live Chrome Results

Live Chrome unpacked extension verification (`http://localhost:3000`, synthetic inputs only):

| Scenario / Fixture | Observed Result in Live Chrome |
| --- | --- |
| Basic form (`test-sites/safe-form/`) | **PASS:** Field interaction metadata captured and persisted; password field classified as `sensitivityHint: "password"`; canary scan of `chrome.storage.local` confirmed zero synthetic field values or canary strings persisted. |
| Dynamic form (`test-sites/dynamic-form/`) | **PASS:** Two dynamically inserted email inputs tested sequentially; first assigned `f_1`, second assigned `f_2`; both captured `focus`, `input`, `change`, and `blur` continuously across sequences `1..20`; diagnostics confirmed `stopped: false`, `degraded: false`, `queuedCount: 0`, `inFlightCount: 0`, `undeliveredCount: 0`. |
| Open vs. Closed Shadow DOM (`test-sites/shadow-dom/`) | **PASS (open) / Unsupported as designed (closed):** Open shadow host `div#open-host` captured `focus`, `input`, `change`, and `blur` on its email input with `inShadowDom: true` on all 4 events and persisted cleanly. Closed shadow host `div#closed-host` remained unobserved per MV3 isolation boundaries. |
