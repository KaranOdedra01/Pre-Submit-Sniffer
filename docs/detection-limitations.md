# Detection coverage

## Saved evidence in 1.4.1

The popup counters summarize saved activity for the current origin. A zero can reflect incomplete checks, discarded unmatched details or expired history. The dashboard’s API table uses the selected site scope. It cannot count missing reports.

Counts and timelines reflect saved reports. By default unmatched requests are omitted, including unrelated polling. Enable unmatched diagnostics for a site in Settings and history if you need those reports. A zero count cannot establish that no requests occurred. Recognized password and one-time-code inputs are skipped, including supported autocomplete hints. Unmarked custom controls may evade recognition. History and rules end with the browser session even if you select seven days.

## Troubleshooting in 1.3.1

The popup can name fetch, XHR, sendBeacon and WebSocket when installation fails or a periodic check finds a changed method. A navigator instance override or a changed XHR or WebSocket prototype can also trigger a warning. Unaffected monitors can keep reporting. A changed wrapper that still forwards calls can produce unverified evidence. A bypass can produce no report at all.

Reload and reactivate to start a new check. The popup describes the top frame only. Background timer throttling can delay warnings, temporary replacements can escape checks and the page can interfere with the checks themselves. The warning does not identify the responsible script.

## Interpreting matches in 1.2.0

Email comparisons ignore capitalization in the domain only. The part before the @ sign remains case-sensitive. Phone matching rejects IPv4-shaped addresses with four valid octets, repeated punctuation and malformed parentheses. Unusual phone formatting can therefore be missed.

The investigation lists each category's reported locations. A match can occur in more than one location. Base64 identifies a successful one-layer decoding step. A body label describes the supported representation seen by the wrapper. No HTTP header or content type is required. The WebSocket label applies only to the outgoing message.

Older records and records that would exceed the 1,024-byte event limit with source labels can lack location details. Missing labels do not imply a missing match. Slow authorization, a worker restart or competing requests may still prevent independent metadata attribution.

History updates can appear slightly after the underlying page activity. Network reports wait briefly for other reports from the same site and the dashboard groups rapid changes. Browser scheduling can extend these delays. Closing the browser or terminating a worker before a write completes can lose pending reports. A delayed history update does not delay the page-level protection decision.

## Frame navigation and browser compatibility

Readiness can be interrupted during navigation, permission changes or worker restarts. A replacement iframe needs its own current permission and document identity. Activity occurring before checks resume can be missed. Temporary top-frame access can require reactivation after a tab-wide loading notification. Browsers lacking dynamic registration can use supported one-shot injection if the remaining extension APIs are available. Missing document targeting cannot be replaced by a blanket frame grant. The release harness targets Chromium. API-adapter tests alone do not establish Firefox, Safari or branded browser support.

The [Edge store installation check](https://github.com/KaranOdedra01/Pre-Submit-Sniffer/blob/main/docs/test-results.md#microsoft-edge-add-ons-installation) covers the popup and offline simulation. Automated release testing loads the unpacked contents of the generated ZIP in Chromium. It does not exercise store signing, automatic updates, every Chrome version or managed-device restrictions. Packaging adds no detection or blocking capability.

## Popup status

Permission, field monitor readiness and request coverage are separate. A ready top-frame check cannot verify every iframe or earlier activity. A missing reply can be temporary. Reloading may restore checks after a site changes a wrapper. Queue overflow and recording failures can leave permanent gaps in saved history. Rechecking the tab refreshes the displayed state without replaying requests.

## Reading protection decisions

The filter includes page-reported allows and cancellations, excluding observed and unverified attempts. Historical records do not identify a prompt, rule or site mode as the cause. A cancelled call may be retried. HTTP and HTTPS overrides cover the entire destination origin, including all paths. WebSocket messages remain observation only. Previously stored WebSocket preferences can be removed. The editor rejects new WebSocket overrides.

## Comparing periods

Counts reflect saved attempts, including page-reported stops. They are sensitive to monitoring gaps, differing browsing activity, permission changes, retention, dropped events and cleared records. A zero does not establish inactivity. The dashboard omits the comparison when no attempts remain or the selected interval has no duration. Chrome metadata and uninspected bodies describe separate aspects of a report. Neither can establish delivery.

### Interpreting the investigation timeline

An edit reference supports a category association. It cannot establish which script read a field or which exact value was sent. Multiple candidates stay ambiguous even if only one remains in history. Older reports, missing records, incompatible hints and delayed timestamps outside the 15-second window can leave an edit unavailable. The dashboard never substitutes a nearby event. Submit timing is page context and cannot establish consent or identify a particular form.

The request timestamp describes a recorded report. The optional Chrome marker indicates a metadata correlation within 750 ms. It cannot establish the request body, dispatch time, receipt or independent confirmation of a page-reported cancellation.

The dashboard range counts retained activity matching the chosen filters. Page size affects only how many rows are displayed at once. Earlier events can move between pages as new reports arrive or retention removes old events. An empty filtered result does not establish that no requests occurred. Outcomes without evidence appear under the unverified filter.

| Surface | Evidence | Protection |
| --- | --- | --- |
| Accessible input, textarea, select, editable controls and forms | Interaction metadata, including dynamic controls and common open shadow roots | None |
| Trusted input events | Email and telephone types, text inputs with email or tel autocomplete, and cc-number autocomplete on text, number, email or telephone inputs. A trailing webauthn token preserves these hints. Phone numbers require 10–15 digits and cards require 13–19 digits and Luhn validation. | Candidates only, no password values or passkeys |
| fetch | API attempt, origin, method, supported explicit body and query | Matching GET, HEAD, POST, PUT, PATCH or DELETE with known destination in Warn or Strict |
| XMLHttpRequest | open and send metadata, supported bodies and query. GET and HEAD ignore a supplied body. | Matching GET, HEAD, POST, PUT, PATCH or DELETE with known destination in Warn or Strict |
| sendBeacon | Attempt, destination, supported data and query | Matching POST with known destination in Warn or Strict (returns false on cancel) |
| WebSocket | Outgoing message data only. Connection URL queries are excluded from message matching. | Observe only |
| Form submit | A trusted submit expires candidates for its form, including in open shadow roots observed after a qualifying edit. Other forms and standalone inputs keep their own windows. | No native form interception |
| Bounded strings | Whole values, nested JSON string values, form-encoded values including a JSON object or array per entry | Eligible on supported fetch, XHR and sendBeacon calls |
| URLSearchParams and FormData | Up to 128 string entries and 65,536 combined value characters, no files. One JSON layer per value. Form-encoded strings also have a 128-entry limit. | Eligible on supported fetch, XHR and sendBeacon calls |
| Request bodies, streams, binary, files, opaque accessors | Unverified, no stream consumption | None |
| Base64, URL query | Standard/URL-safe Base64 strings and URL query parameters (within entry/size budgets) | Eligible on supported fetch, XHR and sendBeacon calls |
| Custom encodings, headers | No dedicated decoding or matching | None |
| Top frame under activeTab | Best effort after activation | Supported fetch only |
| Other frames | A persistent grant for the frame origin and a document handshake are required. Temporary top-frame grants exclude child frames. | Chromium tested with two preauthorized synthetic hosts and an unauthorized sibling. |
| Optional Chrome observation | HTTP(S) fetch and XHR share the xmlhttprequest class. Beacon uses ping. Both hosts need access. Only compatible metadata for inspected matches is annotated. | Passive only. No WebSocket frames, headers, bodies, preflight correlation or delivery verification. |
| Closed shadow roots, workers, native channels, saved APIs | May be invisible | None |

The fetch monitor leaves known invalid methods and detectable GET or HEAD calls with a body to native validation without prompting. It does not try to reproduce every browser validation rule. The URL parser receives the original string, including nonbreaking spaces. A locked or previously consumed Request body is marked separately from an unread, unlocked stream.

When a fetch inherits a Request body, including with a null body override, the stream stays unread and the report remains unverified. A bodyless request can still match a supported URL query.

Direct JSON documents share 256 nodes per body and another 256 per query. Only string values are compared. Object keys and JSON numbers are excluded. JSON inside a parsed string is not decoded again. A form value beginning with a brace or opening square bracket is treated as JSON. Malformed JSON, file entries or exhausted budgets make the whole comparison unverified, even if another entry matched. The monitor passes these calls through.

One Base64 layer is tried for individual strings of 8–4096 characters. Standard and URL-safe alphabets are supported with complete or omitted padding. Invalid encodings and invalid UTF-8 are skipped. Decoded JSON strings, objects and arrays share a separate 256-node budget across body and query. Malformed JSON at this layer also makes the comparison unverified. Some ordinary strings can resemble Base64.

Card candidates and payloads accept contiguous digits or groups separated by single spaces or hyphens. Parentheses, dots and repeated separators are excluded, even for a valid card check digit. This can miss unconventional formats.

Form-encoded strings must have an equals sign in every nonempty pair. Raw keys containing whitespace, slashes, question marks, hash signs or colons prevent form decoding. Percent-encoded keys remain supported. This can miss unusual hand-built forms. Negative numbers and a single decimal point between digit sequences are excluded to reduce amount lookalikes. This also excludes phone numbers written as two groups separated by one dot. A phone in three dotted groups is still eligible.

The first ordinary input.value read within 15 seconds of a qualifying edit may be reported. Coverage excludes passwords, pre-activation access, custom own value properties, native serialization, direct prototype calls and inaccessible frames. Detached fields and reads after submission can be missed. No source file attribution is available. A read alone establishes no transmission. The matcher requires a whole normalized scalar and a recent candidate in the same document. It trims email whitespace and removes common telephone/card separators. String processing is limited to 65,536 characters per value and JSON traversal to 256 nodes. Coincidental equality, duplicate fields and unusual submit flows can cause attribution errors. A submit event can be programmatic or prevented. Timing refers to observed events, not user intent. A new edit starts another candidate window.

An observed API call may throw or never leave the browser. An allowance or cancellation is page-reported. Unsupported bodies and reduced coverage remain unverified. Different origins can belong to the same organization. No tracker reputation, name/address inference, numerical safety score or independent browser request correlation.

Alerts depend on the active document, page instrumentation and a successful worker response. An immediate navigation, a covered frame or a hostile page can prevent display. A matching attempt is distinct from confirmed receipt. No desktop notification is sent. Warn mode asks about eligible calls first and the alert describes the resulting report.

See the [known tracker list](tracker-list.md) for hostname scope, sources and limitations. Service labels rely on page-reported destinations and are independent of delivery and matching evidence.

Wrapper replacement checks run periodically and affect each API separately. A change to WebSocket alone leaves an intact fetch wrapper eligible for cancellation. The popup warning covers the document as a whole. Replacement before injection, suppressed events, controls moved between roots and closed shadow trees can still cause missed or misattributed activity. A submit seen elsewhere in the document does not establish that a standalone input was submitted.

### Evidence validation

Multiple categories in one request contribute one attempt and one match. The dashboard distinguishes a single plausible edit per category from several plausible edits and unavailable records. Even a unique recent edit cannot establish that the website read that specific field. The primary category prioritizes card-like data. JSON numbers are not converted to text for matching. The API breakdown counts retained reports, so it cannot estimate invisible traffic or show that a wrapper is currently intact.

The popup represents the top page. A separately authorized frame may appear under its own origin in the dashboard. Embedded documents can require reloading after permission or pause changes. Document teardown and restoration from the back-forward cache are best effort.

Chrome may require a full browser restart after granting webRequest. Missing, delayed, overlapping or redirected requests, inactive documents, worker suspension and storage limits can leave activity without an annotation. Even a unique pair can be coincidental. Paths and query strings are discarded, so two endpoints on one origin can appear identical.

**Recheck status** verifies the listener and retries registration when possible. It cannot force Chrome to deliver an event. The displayed status is a snapshot across monitored sites since the current listener started. A new worker can show a waiting state alongside older saved annotations. An interrupted comparison is lost and is never reconstructed from history.

The annotation count divides annotated reports by all saved field matches in the selected site scope, including reported stops and unsupported request classes. The uninspected count divides attempts whose inspection status differs from `inspected_metadata` by all saved attempts in that scope. Neither denominator includes requests that produced no report. These ratios cannot measure detection accuracy.

The production field monitor ignores script-dispatched edits and submits. Script-read signals remain page reports and need a recent trusted edit. The isolated monitor checks match categories against recent trusted edits without reading values. This can omit reports when event ordering, shadow boundaries or unusually many simultaneous edits prevent corroboration. Reports that disagree with the current mode or destination rule can be dropped. A same-category edit cannot prove a particular value was transmitted.

Each document allows 20 pending messages and 120 reports per ten-second window. Attempts without a field match are omitted once total usage reaches 16 pending or 108 forwarded. A burst of matches can still exhaust all slots. The bridge remembers the most recent 128 accepted sequence numbers. Failed or evicted records do not trigger a successful recording acknowledgement. The popup can show readiness again after a successful report at least ten seconds after the last omission. Earlier gaps remain.

The browser comparison buffer also discards pending work if more than 128 requests await document checks or more than 128 comparison groups would be needed. New comparisons pause for 1.5 seconds. These limits affect reports and annotations. They do not make a request cancellation decision.

Uninspected bodies cannot produce a valid field match. If evidence accompanies an uninspected body or a missing destination, its action must be unverified. A page can still supply misleading metadata that passes consistency checks. A match alone cannot establish delivery.
