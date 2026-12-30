# Threat model

## Privacy boundaries in 1.4.0

Display assets ship with the extension. No network font, analytics endpoint or new website permission is required. A dark or green status treatment does not establish that all requests were inspected. Check the separate coverage message and the evidence for each attempt.

Session storage reduces exposure after restart. It does not defend against a compromised browser, privileged developer tools or a user sharing identifiable exports. Chrome retains site grants separately. The page can interfere with its own instrumentation. Recognized password and one-time-code controls are excluded, but custom fields and supported request strings can still expose private text. Diagnostics widen the saved request set for one site and session. A restart or reload clears per-site protection choices. Recheck Strict mode before relying on it.

Version 1.3.1 preserves the original URL string during resolution. This reduces discrepancies in rule selection. Page telemetry remains untrusted. Validation reuses only successfully checked origins within one snapshot and checks page and destination schemes independently.

A page can suppress, trigger or forge coverage and disposal events. The popup accepts only known API identifiers and never renders arbitrary page explanations. API replacement may reflect a legitimate framework or polyfill. The extension leaves replacements alone. A successful identity check cannot detect all bypasses or establish that a wrapper installed before activation is native.

Match locations are untrusted page claims. The bridge and stored event validator accept only bounded lists of known locations aligned with the reported categories. They reject duplicates, incompatible request types and body claims for empty bodies. Browser metadata cannot verify a payload location. A possible browser match waits for a retained report and remains subject to permission and document checks even if storage is slow.

Version 1.0.2 checks for contradictory methods, inspection states, payload types and reported protection decisions. The worker rejects new matches without isolated edit references. Saved metadata from older versions can lack those references. These checks cannot make a page report trustworthy. A website can still interfere with page instrumentation. The browser marker describes compatible metadata only.

Development dependencies for HTML parsing and ZIP packaging are locked. Release tests check for affected dependency versions, including nested copies. Run `npm audit` for current advisories. These tools run during testing and packaging and are excluded from the extension bundle.

The warning signal carries a page-supplied sequence number. It cannot supply an edit ID. The isolated monitor uses only its own recent trusted edits and drops the snapshot at the next microtask. The signal and reported decision remain untrusted. Network omission counts describe reports the bridge skipped under load and cannot establish how many requests reached a server.

Multiple small Base64 strings could previously multiply JSON traversal work. The matcher now shares one decoded JSON node budget across all fields and query parameters. Exhaustion leaves the attempt unverified and allows native dispatch. A page can deliberately exceed the limits, so absence of a match cannot establish absence of sensitive data.

## Navigation during startup

Browser-provided document identity and lifecycle are checked separately from page telemetry. The worker discards superseded permission checks and targets cleanup rechecks by document ID. The isolated listener requires an extension sender outside a tab. An untrusted page cannot select the identity used for worker authorization. Each attempt rechecks permissions and pause state. Missing child document IDs, negative frame IDs and inactive documents are rejected. A transient loss of coverage remains possible while registration is pending.

## Distribution integrity

The package validator rejects links, unrecognized files, missing resources and changes to the reviewed permission sets. These checks cannot establish that compiled code or dependencies are trustworthy. Review source, lockfile and workflow changes before distribution. A SHA-256 companion detects accidental changes against a trusted digest. Anyone able to replace both files can supply a different pair. The workflow has read-only repository access and uses no store publishing credentials.

## Troubleshooting and navigation

Directly displaying a rejected browser error can expose a full URL. The popup limits errors and request health to known messages. A change of tab ID in the activation reply or a different origin in a readiness response prevents an activation success message. A same-origin navigation can still replace the document. Popup status is a snapshot and a page can interfere with its request hooks.

## Protection choices

Warning prompts show an origin, supported method, API and categories. A page can imitate prompts or interfere with instrumentation. Do not treat a reported allow as authenticated consent or a reported stop as independent evidence of cancellation. Saved allow rules take precedence over Strict on supported calls. Adding a rule checks for a conflicting key, but simultaneous writes from different dashboards are not atomic. Review the current selector after concurrent edits.

## Comparing exported activity

Page-controlled requests can distort destination rankings. Counts measure retained reports and provide no assurance of delivery or malicious intent. Standard summaries can disclose which origins were active in each period. The reduced export uses an explicit list of daily summary fields and excludes the entire comparison object.

### Misleading event associations

A page can misreport a match. The dashboard checks explicit edit references against recorded context, category and age before displaying a timeline link. It never reconstructs links by proximity. A valid reference and even a matching browser observation cannot authenticate the reported field value or prove server receipt. Browser evidence is shown separately from field attribution.

Heavy traffic can exhaust reporting capacity. The bridge reserves space for reports with recent edit evidence, but page telemetry remains untrusted. A page can still cause omissions or compete for reserved slots following genuine edits. Saturation of pending browser checks invalidates comparisons to avoid attributing a partial burst. A readiness lookup is shared only while pending for the same document. The worker still rechecks permission and frame readiness before annotations.

Form entries can contain structured data designed to consume processing time or produce coincidental matches. Shared entry, size and traversal limits bound inspection. The matcher does not repeatedly decode nested strings. An invalid JSON-like value or a file can prevent a match elsewhere in the form. Such a request remains unverified and proceeds even in Strict mode. Whole-value comparison reduces accidental matches but cannot establish why a page sent that value.

The observation status request is restricted to trusted extension pages. Content senders cannot use it to inspect activity on other sites or activate permissions. A listener registration alone cannot establish visibility. A positive signal can come from another monitored site. The signal resets with the worker and never raises the trust assigned to page telemetry.

Optional browser metadata can corroborate a request pattern. A page can still manufacture an unrelated request with the same origin, method and resource class near a forged report. Redirects can also produce coincidences. The worker excludes ambiguous groups and never upgrades page trust, validates a body from Chrome, asserts delivery or infers cancellation from missing events. No browser annotation affects protection decisions.

The worker binds supported frame reports to the sender's tab, frame, document and origin. Temporary grants cannot authorize child frames. Document replacement invalidates the previous document's readiness, and late stop messages are scoped to their original document. Chrome metadata identifies the reporting context. It cannot authenticate the MAIN-world report. Category corroboration limits attribution to recent eligible edits in that document, and duplicate eligible fields remain ambiguous.

Protect values, request contents, local metadata and user consent. Assume page scripts can replace built-ins, race injection, suppress or fabricate DOM events, reuse saved native functions, encode data or send through workers. A compromised browser or local profile is outside scope.

- User activation or explicit host grants limit injection. Incognito and unsupported origins are excluded. The worker derives attribution from Chrome and separates UI-only operations.
- Allowlisted schemas reject extra properties and noncanonical destinations. The isolated bridge restricts message size and concurrency. A hostile page can still fake valid records, embed identifiers in hostnames or exhaust history. No report authenticates a site or proves server receipt.
- Wrapper checks periodically detect some replacements. An attacker may disable checks or bypass hooks entirely. Silent failure and late injection remain possible.
- Monitor passes calls through. Warn uses a page-world confirmation that a browser can suppress or a page can imitate. A negative result cancels. Strict and destination overrides can disrupt legitimate workflows. An API cancellation does not prevent retries or other channels.
- No native network firewall, cryptographic assurance, browser-wide protection or visibility into backend forwarding. Keep exported reports and the Chrome profile private.

## Storage and evidence boundaries in 0.19.0

Local history is restricted to trusted extension contexts. Worker replies to content scripts contain scoped preferences or recording status. Unexpected storage shapes are excluded from the preferences response. A second consent record protects pauses when history is damaged. Neither copy is tamper-proof against a compromised local profile. An empty profile has no prior settings to recover.

Recent isolated-world edits, bounded replay detection, rate limits and worker policy consistency checks reduce false reports. A page can still fabricate a plausible report following a genuine edit, interfere with local decisions, probe page-visible signals or suppress alerts. A settings change during processing can cause a report to be discarded. Extension UI wording distinguishes reported actions from delivery.

The on-page message can be imitated, hidden or removed by a site. The closed shadow root reduces accidental interference. It does not authenticate the alert. Its only controls show details or dismiss the message. It never asks for data, changes a permission or opens a destination. A page can forge valid-looking reports, so verify activity using the extension UI and treat page evidence as untrusted.

The temporary input accessor is observable in the page world and can affect code that inspects property descriptors. Page code can bypass or replace it or forge a read signal following a trusted edit. The isolated listener ignores supplied values and limits reports to one per recent qualifying field edit. A signal does not authenticate a caller or establish transmission. A site can already inspect the edited input and may infer candidate classification from the accessor.

In Warn mode a monitored page can observe or imitate the prompt language event. The handler accepts only the bundled language choices and defaults to English. This event cannot provide custom prompt text or select a protection mode.

## Consistency of reported evidence

The bridge, worker and stored record validators reject contradictory reports. A body marked uninspected cannot supply a field match. When evidence is present for an unknown destination or uninspected body, its action must be unverified. These checks cannot authenticate a structurally consistent report. Existing invalid network entries can be discarded and counted as dropped during storage recovery.
