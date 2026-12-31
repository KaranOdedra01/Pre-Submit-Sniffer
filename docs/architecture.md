# Architecture

## Display layer in 1.4.1

The popup and dashboard import the shared theme and render the same translated project credit. The static guide has a matching footer for each language. Vite bundles the website font, shield and wave with the extension. The release checker validates the theme assets against the source files. Dark mode is the default when there is no saved preference. The in-page alert uses a closed shadow root and system fonts. No display assets are exposed to websites. See the [interface review](extension-design.md).

## Session storage in 1.4.1

The worker restricts both Chrome storage areas to trusted contexts before use. Startup removes legacy activity and site keys after saving a global review flag. Session storage keeps history, consent, deletion cutoffs, tab readiness, rules and diagnostics across worker suspensions. Only display preferences, a retention limit and a global review flag need to survive browser restart. Chrome grants are independent. A paused origin sets the review flag so a restart cannot silently re-enable monitoring. Reports and badges observe session changes. Unmatched requests can disambiguate in-memory browser observations but enter history only when opted in for that origin. Earlier sections below describe version-specific behavior.

## Request and history handling in 1.3.1

The captured URL constructor resolves the original target against the document base. Fetch skips enforcement for detectable invalid method tokens, forbidden methods and GET or HEAD bodies. The native call runs once with its original arguments. Request inspection uses both the stream lock and prior-use getters without reading the body.

Each validated snapshot keeps separate sets of checked page and destination origins. They expire when validation returns. ASCII byte counts use string length, with UTF-8 encoding for other text. The first read of an older profile moves combined network losses to legacyNetworkLoss. New capacityEvictions count records displaced by either history limit or by the combined byte limit. Capture failures retain separate field and network counters.

## Request coverage in 1.3.0

The page installs the four request monitors independently. XHR needs both open and send. Partial installation disables the wrapper and attempts to restore the original methods. The monitor checks wrapper identity during configuration and every second thereafter. It retains detected gaps for that installation. The isolated script and popup both validate the bounded list of API names. The popup polls the top frame. Disposal invalidates a configured session. These diagnostics do not add stored fields or permissions.

## Match provenance and attribution in 1.2.0

The matcher compares whole scalars from the body and query separately. It shares the existing Base64 traversal budget across both. Each category has a deduplicated list of locations in the optional `evidence.sources` array, aligned with `categories` and isolated-world `editIds`. The primary category and card-first ordering are unchanged. A source describes where the page reported a candidate match. It does not identify a script or resolve duplicate edits.

After authorization and policy checks, the worker enters the page report into the comparison window using its original receipt time. A candidate pair must survive the quiet interval and the page event must be retained before annotation. Clearing comparisons invalidates outstanding confirmations. The worker still checks readiness, permissions, consent and retention before adding the browser marker.

## Storage and refresh behavior in 1.1.0

The worker groups validated network reports from one page origin for up to 8 ms of scheduled time or 20 reports. An origin change flushes the current group. The worker checks each sender, document and policy before grouping. It assigns timestamps at receipt and checks consent and deletion cutoffs inside the serialized storage operation. Each caller checks its own event ID in the retained result before acknowledging the report.

Overlapping consent and session reads can share unfinished work. Another queued operation invalidates the shared lookup. Successful and failed reads release the reference on settlement. No completed authorization result is cached. Duplicate batches and unchanged origin lists skip writes when the snapshot needs no repairs, eviction or expiry cleanup.

The popup and dashboard coalesce storage notifications over fixed 100 ms intervals. Continuous traffic can still refresh the display. Closing the view removes the listener and cancels the refresh and polling timers.

## Worker startup and permission changes in 1.0.2

The worker registers wake-up listeners synchronously. History requests, installation and grant reconciliation, badge setup, preference refreshes and browser correlation wait for Chrome to confirm trusted-only local storage access. On failure the worker disables observation and uses session readiness records to request that existing monitors stop. Basic extension status and tab cleanup remain available.

Permission removal invalidates pending comparisons. An in-memory counter also invalidates asynchronous checks already past the comparison timer. Network reports with a match must carry isolated-world edit references for each category. A null entry still means several edits could fit. These references do not establish delivery or prove the page's claim.

## History and warning decisions in 1.0.1

The serialized monitoring store writes deletion times to session storage before clearing local history. It filters incoming field records by capture time and network records by worker receipt time. The global cutoff applies to all sites. A site cutoff applies only to its own origin. Events in the same millisecond as a clear are discarded conservatively.

Before a synchronous warning, the isolated monitor snapshots current category-to-edit references. Only a matching sequence during that call can use the snapshot. The next microtask discards it. The dashboard still requires an edit within its normal 15-second window to display a linked timeline entry, so a delayed decision can appear without an attributed edit.

The isolated bridge batches valid queue and rate-limit omissions over 250 ms. The worker checks document readiness, authorization, integer bounds and consent before updating the existing dropped network count. Closing a document before delivery can lose a pending count.

The in-memory matcher compares complete strings and maintains separate phone and card normalization rules. It expands at most one layer of Base64 per scalar, with one traversal budget for decoded JSON across both body and query. Decoded strings stay in the matcher. The evidence schema and message boundary are unchanged.

## Document readiness in 0.31.0

An iframe navigation can trigger a loading notification for the whole tab. The worker still clears tab state, including temporary access. For loading events without a replacement URL, the session store reports the document IDs removed by that exact cleanup. The worker sends a targeted `PSS_RECHECK` to each previous document. A surviving isolated monitor makes a fresh `FIELD_MONITOR_READY` request. A reply to the recheck alone never grants readiness. Departed documents are ignored.

Pending handshakes are scoped to the worker session, tab and frame. A newer handshake supersedes the previous one. A stop cancels a pending request only for the matching document. The content monitor ignores superseded replies, cancels timers on page hide or teardown and avoids installing duplicate network hooks. Child startup and cleanup rechecks retry at most twice, after 100 and 400 ms, for transport or internal failures. Explicit denials and malformed replies stop the monitor.

## Release verification in 0.30.0

Both standalone and ZIP builds read the same validated file set from `dist/`. Build-time checks cover package and manifest versions, declared permissions, entry points, local HTML references, icon dimensions, guide images and unexpected files. The ZIP writer sorts entries, fixes timestamps and compares decompressed bytes with each input. Release checks load this extracted copy into three disposable Chromium profiles via the existing test harness. The ZIP dependency runs in Node only. Publication requires a separate decision.

## Popup readiness in 0.29.0

The popup reads extension status, the active tab and the worker summary on initial load and explicit recheck. A recheck cancels the previous readiness subscription and invalidates late poll results. Both temporary activation and persistent access can enter a bounded readiness check. The popup checks the activation response against the tab ID and origin before reporting success. It distinguishes absent access from a site or global pause while retaining the existing worker status values.

While active, the popup checks the top frame every 1.5 seconds. It accepts only recognized diagnostic labels and ignores superseded responses. A paused tab retains its site-scoped dashboard links without polling the page.

## Protection controls in 0.28.0

The rule list puts saved overrides first, followed by destinations from fetch, XHR and sendBeacon reports. Keys retain the existing `fetch-rule:` prefix for compatibility. Adding a rule checks the current key before writing. Existing entries are edited via their selector. The form remounts when changing sites and reset requires confirmation for the listed site keys. Monitor leaves overrides inactive. Warn and Strict apply an exact destination rule before the default prompt or cancellation for eligible calls.

The decision filter derives its view from retained allowed and cancelled page reports. It reuses activity history, pagination, retention and export filters. No additional audit store is created.

## Request comparisons in 0.27.0

`request-comparison.ts` aggregates saved request metadata for the selected origin in website reports and the filtered, date-limited event set in `export-data.ts`. The local calendar selection is clipped to the current time and retention boundary. The midpoint splits elapsed milliseconds, so the two halves may span different local clock hours during a daylight saving change. The midpoint belongs to the later half. Requests with missing destinations share a separate null bucket. `comparison-panel.tsx` ranks up to five destinations by before-submit matches in website reports and by all scoped attempts in export previews. Each request contributes once per relevant metric, even if several categories matched.

### Investigation view (0.26.0)

`edit-links.ts` resolves the existing isolated-world references against saved field events, independently of the visible page and request filters. It checks ID, tab, known frame, origin, non-password input edit, category and a saved age from 0 to under 15 seconds. `investigation.tsx` orders eligible edits by time and sequence, followed by the request report. Times are local renderings of stored timestamps. The browser marker has no independent stored timestamp and appears only as supporting evidence. Confidence wording is derived at display time and does not change risk priority or protection decisions.

## Dashboard history in 0.25.0

The dashboard memoizes site-specific fields, edit references, network events, destination counts and rule addresses. The activity filter module combines API, reported outcome and destination with the selected request group or priority. A stale destination stays selected with zero results until cleared. Field-only groups and All reset request refinements. Missing outcome evidence is treated as unverified.

The activity list renders a slice of 25 records. Separate controls limit destinations and site rule editors to 12 per list, reducing simultaneous rule reads and subscriptions. Filter changes reset the activity page. Shrinking histories clamp the current page. Every page starts with its own date heading. The keyboard skip control focuses the feed without changing hash routing, and a live status announces changes to the range.

Summary panels use the website scope. Export receives the entire filtered timeline before pagination. The existing filter string includes selected API and outcome labels when applicable. Reduced exports retain the filter and continue to omit origins and event details. Pagination and request filters stay in page memory.

## Busy pages and long-lived documents in 0.24.0

The DOM observer owns the document and open-root registrations. Each mutation delivery scans overlapping additions once and checks connectivity after removals. Moving a host in the same document keeps its listeners. Detached hosts and nested roots lose their observers and capture listeners. Reinsertion can discover them again. Page teardown and page-hide flushing use the same cleanup path.

The isolated bridge reserves the last four of 20 pending messages and the last twelve of 120 window slots for matching attempts. It checks absolute saturation before parsing the page event. The existing evidence checks still apply to reserved slots. Synchronous messaging errors and rejected promises release their slots. The health indicator can recover on successful recording after a quiet interval, while detected wrapper tampering remains visible.

The optional Chrome listener shares a pending readiness lookup across requests with the same tab, frame, document and origin. The result is discarded on settlement. Clearing the correlation buffer invalidates outstanding results. More than 128 simultaneous pending observations clears pending correlation and suspends new comparisons for 1.5 seconds. Final annotation still checks readiness, permission and storage consent.

Storage measures the serialized history once before trimming. Eviction subtracts each removed event's UTF-8 size and comma, adjusts for the capacity counter's digit count and verifies the final serialized size. It retains the largest newest suffix that fits. Field history and settings keep their existing priority.

## Payload inspection in 0.23.0

The MAIN-world matcher collects complete string values from supported bodies. FormData, URLSearchParams and form-encoded text share an entry collector. When a form value starts with an object or array delimiter after whitespace, the collector parses it once and visits its string leaves. All entries share the same value-length and JSON traversal budgets. The matcher never recursively decodes strings inside parsed JSON. Numeric field candidates and request values use the same formatting rules.

The reporting step maps unsuccessful scalar inspection to the existing uninspected status and unverified action. Previously a metadata classification could survive a failed body check. Bodyless requests skip matching. XHR GET and HEAD use the same absent body for classification and comparison, while native send receives the original arguments. Activity explanations use existing metadata. No new report fields or permissions are required.

## Observation diagnostics in 0.22.0

The worker checks its optional listener synchronously at startup, following Chrome's [service worker event guidance](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/events). Registration failures are isolated from page monitoring. Permission grants and authorized dashboard checks retry registration. The worker checks the exact callback with `hasListener` and preserves a healthy listener and its pending comparisons. Replacing a missing listener clears the old comparisons. Revocation clears the in-memory state even when Chrome has already invalidated the API binding.

Only trusted extension UI can request `PSS_OBSERVATION_STATUS`. The worker checks the permission and returns one of `off`, `unavailable`, `waiting` or `received`. A single in-memory flag tracks whether eligible browser metadata reached a session-ready frame during the current listener lifetime. No URL, tab, frame identifier, timestamp or request count is returned. The dashboard shows a separate unknown state if the check fails. It refreshes on focus, permission changes, changes in saved attempt or annotation totals, and manual checks. It never polls to keep the worker alive.

The website filter applies only to the saved counts. Worker status is global. Neither status nor saved counts change protection policy.

## Optional browser observation in 0.21.0

The worker registers a passive onBeforeRequest listener when the API is available at startup or after a grant. It reduces eligible HTTP(S) events to origins, method, resource class and Chrome document scope. Both browser and page inputs require session readiness. Only retained attempts enter the page side of the comparison. The worker uses its own arrival times.

The in-memory comparison groups by tab, frame, document, initiating origin, destination origin, method and resource class. A pair must arrive within 750 ms. After 750 ms of quiet, competing events on either side disqualify the group. Overflow at 128 groups clears pending work and briefly suspends matching. Permission removal clears pending groups. Worker shutdown loses pending observations.

Before updating a record, the worker checks readiness and permission again. Serialized storage checks consent, eligibility, size and continued existence. The only persisted addition is an optional `browserObservation` value of `onBeforeRequest`. The content message schema rejects this property. The dashboard and detailed JSON export retain separate page and browser evidence. No browser-only records are created.

## Document and field correlation in 0.20.0

The worker uses the existing session frame registry. A Chrome document ID distinguishes successive pages in the same tab and frame. Registering a replacement updates that frame's entry. The top-frame entry also updates popup readiness in the same session write. Child readiness never sets top-frame status. For a child the worker checks its own persistent grant, live tab and pause state. It targets settings refreshes and stop messages to individual documents. A stop only removes the matching document. The worker uses Chrome sender attributes for attribution. Document IDs stay in session storage.

The page matcher normalizes bounded scalars once and reports distinct categories in card, email, phone order. The first category remains available to single-category readers and preserves card review priority. The isolated listener requires independent recent edit metadata for every category. It rejects page-provided edit references. It adds the locally generated edit event ID when there is one eligible edit in a category and a null reference when several edits qualify. The dashboard joins against retained input events by event ID with tab, frame and origin checks. A missing link may reflect queue timing, expiry or eviction. Historic single-category reports still render.

```mermaid
flowchart TD
    UI[Popup] -->|User activation| SW[MV3 worker]
    SW -->|Authorized document| ISO[Isolated field monitor]
    ISO -->|Ready and start| SW
    SW -->|Inject packaged script| MAIN[Page world API wrappers]
    MAIN -->|Untrusted metadata only| ISO
    ISO -->|Validated messages| SW
    SW -->|Bounded history| DB[Chrome session storage]
    SW -->|Session grants| Session[Chrome session storage]
    DB -->|Changes trigger refresh| Report[Popup and dashboard]
    Report -->|History and deletion| SW
```

Vite builds the two React extension pages, service worker and standalone isolated and MAIN world scripts. The worker checks the extension sender ID, tab authorization, pause state, readiness and sender document. Tab, frame, page origin, network event ID and storage timestamp come from Chrome or the worker. Storage updates run through a shared queue. The existing chrome.storage repository remains the single history store.

The isolated field monitor sends metadata batches. Separately, the page script watches trusted input events and compares bounded ephemeral candidates with supported API arguments synchronously. No cross-context value identifier is needed. It drops candidates for a submitted form and clears candidates during teardown. Exact value comparison occurs in the same document without a stable hash or exported fingerprint.

The page monitor observes submit events on the window and on open shadow roots containing qualifying edits. The expiry sweep removes unused root listeners. Submission clears candidates and pending read hooks belonging to that form. Standalone fields keep their own expiry. Each API has separate wrapper integrity state. A changed wrapper degrades reports for that API and the popup still shows an overall coverage warning.

XHR tracking makes the proposed method and destination available during synchronous OPENED callbacks. If native open throws, the wrapper restores the prior metadata unless a nested open has replaced it. FormData and URLSearchParams inspection uses prototype methods captured at injection to avoid calling instance overrides.

The isolated bridge validates custom event strings, caps outstanding attempts at 20 and forwards at most 120 attempts per ten-second window per document. It rejects repeats among the last 128 accepted sequence numbers. A match requires evidence of a trusted edit in the same category within 15 seconds. The isolated listener keeps up to 32 weak control references with categories and expirations. It never reads the value. A form submission removes references for that form.

MAIN checks the isolated listener through observable, forgeable DOM signals. The worker checks sender authorization and report shape, checks reported decisions against current site policy, and assigns origin, frame, tab, timestamp and event ID. A positive recording acknowledgement requires the assigned ID to remain in the persisted result. A successful acknowledgement allows the content script to show an alert. The dashboard obtains sanitized history through UI-only worker messages.

The 0.3.0 popup links to the dashboard with a tab number in a URL fragment. The dashboard resolves the current site through the existing monitoring state request. If it cannot resolve the tab, it shows the full history with a notice. The filter covers saved events for that site across tabs. Selecting a destination narrows only the activity list and download. The summary always describes the latest match for the selected website scope.

In 0.4.0 the popup and dashboard share display preferences and an offline guide. The worker observes the existing local history key, validates the state and updates the global Chrome action badge. A storage change takes precedence over a pending startup read. Counts are recalculated on history changes or worker startup. The practice dialog renders only local component state and never calls the monitoring bridge.

In 0.5.0 the isolated network bridge shows an alert after the worker accepts a validated matching report. The closed shadow root uses text nodes, local styles and no external resources. One active message per instrumented document shows the latest match and groups additional matches. It normally closes after 12 seconds without a new match. Hover, focus, expanded details or a hidden tab can extend visibility. Muting alerts or tearing down the monitor removes the message and timer.

## Website reports

The popup links to the dashboard using a tab ID. The dashboard resolves the current origin through the existing popup client. SiteReport reads the same validated history as the timeline. It groups retained records across tabs by exact page origin. Only attempts with a category and before-submit timing contribute to the destination breakdown. The uncertainty count covers all attempts with missing evidence, unverified action or an uninspected body and can overlap with matches. Print styles hide navigation and the site picker. The report adds no storage, permission or message types.

## Visual data flow map

FlowMap groups the dashboard's validated, site-filtered request history by exact source and destination origin. Missing destinations stay in an unknown group within their source. The default filter requires both a matching category and before-submit timing. Counts include reported cancellations. Expanded details use the same saved metadata. No extra events, permissions, remote lookups or persistent map settings are needed.

## Privacy risk indicators

The dashboard, report, flow map and popup derive review priority locally with privacyRisk in security/risk-engine.ts. It uses validated request metadata without additional storage, remote services or permission changes. Missing evidence, unverified outcomes, unknown or unverified destinations, unreadable bodies and changed wrappers take precedence over match classification. Otherwise a before-submit match is prioritized by category and exact origin comparison. The indicator is independent of enforcement and does not change the underlying request or evidence.

## Script activity

After existing candidate classification, the page monitor temporarily adds an own value accessor on eligible inputs. It forwards the original getter and setter and removes its accessor after a read, another edit, submit, expiration sweep or disposal. The first read queues a value-free DOM signal. The isolated listener checks the control and accepts at most one report per recent trusted edit. Both field validators restrict the script_read event to supported input metadata. Records reuse the field queue, origin attribution, retention and deletion. The risk engine, badge, alerts and request counts use network events only.

## Weekly summary

The dashboard passes the selected website's retained records or all sites to summarizeWeek. Calendar boundaries use local midnight, including daylight saving changes. Future events and records outside the retention period are excluded. The summary ranks source origins by matching attempts and destination origins by all attempts, with unknown destinations counted separately. It uses no background task or separate archive. The existing UI-only retention message also accepts 168 hours. The default remains 24 hours and existing storage caps apply.

## Languages

The popup and dashboard load the local ui-language preference and subscribe to changes. The two bundled message catalogs use English source strings and translations for Hindi and Gujarati. Missing or invalid language codes fall back to English. Display text is translated separately from storage keys, mode identifiers, filter values and network metadata. The isolated content script updates the current alert in place. In Warn mode it passes the language code to the page wrapper so the existing confirmation can display the selected language. The wrapper uses only bundled messages.

## Known tracker labels

The popup, dashboard and isolated alert renderer use the same packaged hostname rules. The dashboard groups listed attempts by service within the selected source scope. Each group counts attempts and the subset with matching form data separately. Classification does not change the original evidence, priority, cancellation, alert eligibility or exported event schema.

## Downloadable reports

The dashboard passes its filtered timeline to export-report.tsx. The export-data.ts module restricts records to the retention window and inclusive local dates, groups attempts by destination, day and local tracker service, and projects selected event metadata onto an explicit list of fields. TrackerSummary shares the provider counts. Chrome prints the summary using print CSS. A short-lived blob URL provides JSON without new permissions, storage or messages.

## Interactive lessons

DisplayTools opens the Learning dialog in the popup or dashboard. Four bundled scenarios use the local translation catalog. Component state tracks the current clue, selection and missed questions until restart or dismissal. The dialog uses no monitoring APIs, extension messages, external resources or persistent state.

## Testing playground

The shared popup and dashboard toolbar mounts Playground. A local scenario and stage control the simulated field, request route and tracker label. Changing the mode resets the Warn decision. Each new example clears the prior outcome, and closing unmounts all practice state. The view uses the existing local tracker catalog and route component. It does not call page instrumentation, storage, extension messaging or network APIs.

## Storage reads

Each mounted history view allows one worker read at a time. Concurrent changes request one follow-up read. The 30-second refresh still runs for retention. Site and destination controls watch their own keys and ignore late initialization results after newer changes. The worker limits local storage to trusted contexts before handling monitoring messages. PSS_REFRESH carries no settings. PSS_PREFERENCES returns validated site mode, destination overrides and four display preferences scoped by the sender origin. Only trusted contexts perform the older getKeys fallback.

The worker writes global enablement and paused origins to pss_consent_v1 alongside the backwards-compatible history snapshot. Legacy valid snapshots migrate on access. Conflicts trigger a global pause and preserve the union of valid site pause lists. An unrecoverable history object is replaced with empty history and a global pause. A separate review marker triggers teardown of ready monitors and a popup notice until explicit resumption. A completely empty local store is treated as a new installation. Both field and network recording recheck pause state inside the write queue.

## Illustrated setup

Guide opens the packaged setup/index.html page in a new tab. A language fragment selects one of three sets of captions with CSS. All screenshots and the logo load locally. The guide has no script, stored preferences, host access or new runtime messages. The GitHub packaging script reads the screenshot paths from docs/setup.md and generates an expandable README section using the shipped images.
