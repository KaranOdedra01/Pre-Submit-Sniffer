# AGENTS.md — Pre-Submit Sniffer

> **Project purpose:** Build a local-first Chrome extension that helps people understand when websites access sensitive form data and when supported browser APIs attempt to transmit it before the user intentionally submits a form.
>
> **Product promise:** “Your data shouldn't leave before you say so.”
>
> This file is the project's durable instruction set for Antigravity agents and any AI coding assistant working in this repository. Read it before changing code.

---

## 1. Mission and product positioning

Build **Pre-Submit Sniffer**, an advanced portfolio-quality browser privacy/security extension.

The core investigation flow should help a user understand:

1. Which sensitive field was interacted with.
2. Whether a supported page script or browser API attempted to include matching data in an outgoing request.
3. Which destination and request mechanism were involved.
4. Whether the request was merely observed, successfully prevented by the extension, allowed by the user, or could not be verified.
5. What the extension could and could not inspect on that page.

The main differentiator is **evidence-backed correlation** between field activity, page-script instrumentation, and browser-observed network metadata where available. Do not build merely another generic PII warning popup.

This is a **portfolio project**, not an enterprise DLP product. Prioritize demonstrable correctness, clear limitations, privacy, maintainability, and meaningful tests over an inflated feature list.

## 2. Non-negotiable engineering principles

- **Never claim universal interception or protection.** Browser extensions cannot inspect or block every possible data path.
- **Never confuse field access with transmission.** A script reading a field is not proof that data left the browser.
- **Never confuse an observed request with a confirmed leak.** Report the evidence and confidence level.
- **Never claim a request was blocked unless the extension has evidence that the supported transmission path was actually prevented.**
- **Never persist raw PII, raw form values, raw request bodies, passwords, or authentication tokens.**
- Process candidate values in memory only. Redact immediately after matching. Store only the minimum metadata needed for an investigation.
- Do not send page contents, form values, request bodies, browsing history, or event data to a remote service. The v1 product has no backend.
- Do not add AI, cloud analysis, accounts, payments, or a global reputation service to v1.
- Prefer small, reviewable changes. Do not rewrite working modules without a concrete reason.
- Do not silently change the product scope, architecture, data model, permissions, or security posture.
- Do not invent test results, browser capabilities, API support, or successful blocking.
- Use explicit names and types. Avoid `any`; if unavoidable at an external boundary, validate and narrow immediately.
- Keep all user-facing claims consistent with tested behavior and documented coverage.

## 3. Target stack and architecture

### Required stack

- Chrome Extension Manifest V3
- TypeScript with strict type checking
- React for extension UI
- Vite for bundling
- Tailwind CSS for styling
- Chrome Extensions APIs
- IndexedDB for local event history and settings where appropriate
- Vitest for unit/integration tests
- Playwright and controlled local test pages for browser-level tests
- Recharts only if charts materially improve the investigation dashboard

Do not introduce a server, MongoDB, Express, authentication, or cloud database for v1.

### Architectural layers

1. **Browser interface:** popup, investigation dashboard, settings, site report.
2. **Field monitoring:** detects supported form controls and records interaction metadata.
3. **Page instrumentation:** observes supported JavaScript network APIs in the page's MAIN world.
4. **Browser observation:** uses supported extension APIs for independent request metadata where available.
5. **Detection intelligence:** PII classification, normalization, ephemeral matching, correlation, confidence and risk explanations.
6. **Protection:** monitoring, warning and supported blocking behavior.
7. **Local storage:** sanitized evidence, settings and user-controlled history deletion.

Keep modules separated by responsibility. Shared types should live in a small shared package/module and must not import browser UI code.

### Suggested repository layout

Adapt this structure to the existing repository rather than blindly replacing it:

```text
pre-submit-sniffer/
├── AGENTS.md
├── README.md
├── package.json
├── tsconfig.json
├── vite.config.ts
├── extension/
│   ├── manifest.json
│   └── src/
│       ├── background/
│       │   ├── service-worker.ts
│       │   ├── permissions.ts
│       │   └── rule-manager.ts
│       ├── content/
│       │   ├── field-monitor.ts
│       │   ├── dom-observer.ts
│       │   └── message-bridge.ts
│       ├── instrumentation/
│       │   ├── fetch-monitor.ts
│       │   ├── xhr-monitor.ts
│       │   ├── beacon-monitor.ts
│       │   └── websocket-monitor.ts
│       ├── detection/
│       │   ├── pii-detector.ts
│       │   ├── normalizer.ts
│       │   ├── fingerprint.ts
│       │   └── correlation-engine.ts
│       ├── security/
│       │   ├── risk-engine.ts
│       │   ├── protection-engine.ts
│       │   └── redaction.ts
│       ├── storage/
│       │   ├── database.ts
│       │   └── repositories/
│       └── shared/
├── dashboard/
│   └── src/
│       ├── components/
│       ├── pages/
│       ├── charts/
│       └── layouts/
├── test-sites/
│   ├── safe-form/
│   ├── leaking-form/
│   ├── session-replay/
│   ├── encoded-payload/
│   └── websocket-test/
├── packages/
│   ├── shared-types/
│   ├── pii-rules/
│   └── test-fixtures/
├── tests/
└── docs/
    ├── architecture.md
    ├── threat-model.md
    ├── privacy-policy.md
    └── detection-limitations.md
```

The dashboard must be bundled and opened as an extension page (for example, an extension dashboard route). Do not create a separately hosted dashboard for v1.

## 4. Chrome extension security and platform constraints

These constraints are mandatory design inputs, not optional implementation details.

### Manifest V3

- Use Manifest V3.
- Keep permissions minimal and justify each permission in `docs/` and the README.
- Do not request broad host permissions by default unless a feature genuinely requires them and the reason is documented.
- Prefer optional permissions or user-initiated site access when practical.
- Do not collect browsing history.
- Do not use remotely hosted executable JavaScript or remotely loaded code.
- Do not assume an extension service worker remains alive indefinitely. Persist necessary state and handle worker restarts.
- Avoid placing secrets in the extension package. There should be no API keys or server credentials in v1.

### MAIN-world instrumentation

- Content scripts normally run in an isolated world. Page API instrumentation may require a script injected into the page's MAIN world.
- MAIN-world code shares the page's environment. A hostile or unusual page can inspect, replace, or interfere with wrappers.
- Treat instrumentation as **best-effort visibility**, not a trusted security boundary.
- Preserve native API behavior when monitoring. Do not change return values, promise behavior, event order, exceptions, or request semantics except when the user has explicitly chosen a supported block action.
- Make wrappers resilient to being absent, replaced, or invoked in unusual ways.
- Clearly label coverage gaps and instrumentation failures.

### Network APIs

Implement and test supported paths independently:

- `window.fetch`
- `XMLHttpRequest.open` and `XMLHttpRequest.send`
- `navigator.sendBeacon`
- `WebSocket.send` (outgoing messages only; do not imply visibility into all WebSocket frames or browser internals)
- Form submission paths where observable
- FormData and common URL-encoded/JSON payload representations

Important limitations:

- Request and body types vary. `Request` objects, streams, `Blob`, `ArrayBuffer`, `FormData`, URL parameters, nested JSON and custom serialization require careful handling.
- Do not consume a one-shot stream just to inspect it.
- Do not clone or read a body unless the behavior is proven safe for that body type.
- Mark unsupported or unreadable payloads as **uninspected/unverified**, not clean.
- Do not assume every request is visible to page wrappers. Service workers, browser-native paths, cross-origin frames, workers, extensions, and other mechanisms can create gaps.
- Do not claim that WebSocket connection observation means all messages are inspected.
- Do not claim backend forwarding is visible. A website server may forward data after it reaches the server; the extension cannot observe that server-side action.

### Browser network observation and blocking

- `chrome.webRequest` may provide request metadata and some request-body information under the applicable permissions and conditions. Availability is limited and must be verified against current Chrome documentation and actual tests.
- Ordinary Manifest V3 extensions generally cannot use blocking `webRequest` listeners as a general dynamic body-inspection firewall.
- `declarativeNetRequest` applies declarative rules. It is not a general arbitrary request-body inspection engine and cannot dynamically decide based on arbitrary PII in a request body.
- Use DNR only for rules it can actually express, such as supported domain/resource/URL patterns.
- Distinguish page-API cancellation from browser/network-level blocking.
- Keep an explicit capability matrix by API, payload type, frame context, and protection behavior.

Before implementing or changing these mechanisms, consult current official Chrome documentation:
- https://developer.chrome.com/docs/extensions/reference/manifest/content-scripts
- https://developer.chrome.com/docs/extensions/reference/api/webRequest
- https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest

If current documentation conflicts with an assumption in this file, stop, explain the conflict, and propose a safe update before coding.

## 5. Detection and privacy requirements

### Field monitoring

Support, where accessible:

- `input`
- `textarea`
- `select`
- `contenteditable`
- dynamically inserted controls
- common open Shadow DOM cases
- frame-aware metadata when the extension has the required access

Record metadata such as:

```ts
interface FieldEvent {
  fieldId: string;
  fieldType: string;
  eventType: "input" | "change" | "focus" | "blur" | "submit";
  timestamp: number;
  frameId?: number;
  pageOrigin: string;
}
```

Do not store the typed value. Password fields must never be read or matched as ordinary text. Record only that a password-type field was interacted with, if that metadata is needed.

### PII detection

Build deterministic, explainable detectors first. Candidate categories may include:

- email
- phone number, including synthetic Indian test cases
- name (contextual heuristic only; avoid claiming certainty)
- postal address (contextual/structured heuristic only)
- payment-card-like number with Luhn validation
- API-key or secret-like patterns
- government-identifier-like patterns only with conservative rules and synthetic fixtures

Do not claim that a regex can reliably identify every real-world name, address, identity number, or secret. Expose category confidence and detection method.

Use only synthetic test values. Never ask the developer to paste real personal data into test pages or logs.

### Matching and fingerprints

- Normalize values in memory for comparison.
- Use a short-lived, per-session keyed HMAC or equivalent keyed fingerprint if correlation requires a stable token.
- Do not use plain unsalted hashes for predictable values such as email addresses or phone numbers.
- Keep the key ephemeral and discard it when the relevant tab/session ends.
- Do not log candidate values, normalized values, fingerprints that can be reused across sessions, or request bodies.
- Redact before sending any event across extension contexts.
- Ensure error messages and debug logs cannot leak sensitive values.

### Evidence model

Use explicit evidence status and provenance. An example shape:

```ts
type EvidenceStatus =
  | "observed"
  | "blocked"
  | "allowed"
  | "unverified";

interface LeakEvidence {
  eventId: string;
  fieldType: string;
  destination: string;
  requestMethod?: string;
  requestApi: string;
  detectedAt: number;
  beforeSubmit: boolean | "unknown";
  confidence: number;
  status: EvidenceStatus;
  evidenceSources: string[];
  limitations: string[];
}
```

This is illustrative; refine types based on implementation. A status of `blocked` requires evidence that the relevant supported path was prevented. Use `unverified` when the extension cannot establish what happened.

### Correlation

Correlation should require evidence, not just temporal coincidence. Consider:

- recent interaction with a matching field
- exact or appropriately normalized in-memory value match
- request API and payload visibility
- request destination and first-/third-party relationship
- time window
- frame and tab identity
- whether a submit event occurred
- instrumentation and observation coverage

Keep the raw candidate value in memory only for the shortest practical period. Never put it in UI state, persisted events, analytics, logs, or error reports.

## 6. Risk explanations and protection modes

Risk scores must be explainable. Do not present a score as a scientifically validated safety rating.

Potential factors:

- sensitive data category
- destination relationship (same-site or third-party)
- transmission before an observed user submit
- known tracker/session-replay classification, if supported by a maintained local list
- unknown destination
- confidence and coverage limitations

Do not label all third-party requests malicious. Payment processors, identity providers, analytics tools and embedded services may have legitimate reasons to receive data.

Provide these modes:

1. **Monitoring (default):** observe and report; do not interfere.
2. **Warning:** pause or cancel only supported instrumented page-API calls where safe; let the user allow or cancel. Clearly state when the path cannot be paused.
3. **Strict:** block only clearly identified supported transmissions and configured DNR rules. Explain the coverage limits.

Never silently break a site's normal operation. Provide per-site controls, an allowlist, a blocklist where technically supported, and an audit trail that does not contain PII.

## 7. UI and user experience

The UI should be clear, calm, and evidence-led. Avoid fear-based language and exaggerated red alerts.

### Popup

Show:

- current-site monitoring state
- protection mode
- recent verified/observed events
- confirmed supported blocks
- link to the investigation dashboard

Do not show a universal “safe” badge merely because no event was detected.

### Investigation dashboard

Suggested sections:

- Overview
- Live activity
- Investigation details
- Website reports
- Protection rules
- Settings and data controls

Each investigation should explain:

- field category (never the value)
- destination
- request API and method, if known
- whether the event occurred before an observed submit
- evidence sources
- status: observed / blocked / allowed / unverified
- confidence and limitations in plain language

### Data controls

Provide:

- clear current-site history
- clear all local history
- retention controls
- export of sanitized reports only
- clear explanation of what is stored and what is never stored

Ensure the user can delete local records. Do not imply that uninstalling the extension is the only way to remove history.

## 8. Test strategy — required, not optional

Create controlled local test sites using synthetic data. Include at least:

1. Safe form: sends only after explicit submit.
2. Early fetch: sends a synthetic email during typing.
3. XHR-on-blur: sends a synthetic phone number when focus leaves a field.
4. Session replay simulation: reads fields or emits synthetic telemetry; distinguish reading from transmission.
5. Encoded payload: JSON, URL-encoded and Base64 test cases where feasible.
6. WebSocket test: synthetic outgoing message.
7. Dynamic form: fields inserted after page load.
8. Multiple forms and multiple sensitive fields.
9. Cross-origin iframe tests where permitted.
10. Shadow DOM tests, documenting open/closed limitations.
11. Legitimate third-party/payment-style test to measure false positives.
12. Unsupported body and stream tests.
13. Instrumentation tampering test: page replaces a wrapped API.
14. Service-worker restart and extension reload tests.

Test the distinction between:
- field interaction
- script field access (only if specifically instrumented)
- outgoing request attempt
- observed network request
- confirmed supported cancellation
- unknown/unverified outcome

### Quality gates

Do not invent passing percentages. Measure and report actual results by API and payload type.

Track at minimum:

- true positives and false positives per synthetic scenario
- unsupported/uninspected payload rate
- request attribution accuracy
- supported block success rate
- page behavior regressions
- event processing latency
- proof that persisted storage contains no raw PII

A test suite must include negative cases. A detector that flags every request is not successful.

## 9. Development workflow for Antigravity agents

Work milestone by milestone. Do not implement the entire roadmap in one task.

For every task:

1. Inspect the repository and read this file.
2. Summarize the existing architecture and relevant files.
3. State the exact implementation plan and any assumptions.
4. Identify security, privacy, compatibility and scope risks.
5. Make the smallest coherent change.
6. Add or update tests with the implementation.
7. Run relevant tests, lint, typecheck and build.
8. Inspect the diff for accidental changes, secrets, raw PII logging, permission expansion and unrelated refactors.
9. Report exactly what changed, commands run, results, limitations and remaining work.
10. Stop and ask before making an architectural or permission change not already approved.

### Agent coordination

When using multiple agents:

- Assign non-overlapping files or modules.
- Give each agent the relevant requirements from this file.
- Have one coordinating agent own shared types, integration and final review.
- Do not let multiple agents edit shared contracts or manifest permissions simultaneously.
- Require agents to report assumptions and tests, not just “done”.
- Integrate only after reviewing diffs and running the full test suite.

### Commands

First inspect the actual package scripts. Do not assume commands exist. Use the repository's package manager and lockfile; do not switch package managers without approval.

Expected quality gates, if configured:

```bash
npm run lint
npm run typecheck
npm test
npm run build
```

On Windows PowerShell, use equivalent commands supported by the project's package manager. Do not delete lockfiles or dependency directories as a routine troubleshooting step.

## 10. Milestone plan

### M0 — Foundation

- Inspect environment and scaffold only what is needed.
- Set up strict TypeScript, Vite, React and Manifest V3.
- Create a minimal popup and extension service worker.
- Establish test, lint, typecheck and build commands.
- Verify the unpacked extension loads in Chrome.
- Document permissions and local development instructions.

**Exit criteria:** extension loads; popup opens; build and baseline tests pass; no unnecessary permissions.

### M1 — Field monitoring

- Detect supported field types and interaction events.
- Handle dynamic DOM changes.
- Capture origin, frame and timestamps where available.
- Never store field values.
- Add synthetic test pages and negative tests.

**Exit criteria:** metadata-only field events work for documented supported cases.

### M2 — Network instrumentation

- Implement fetch, XHR and sendBeacon monitoring first.
- Add WebSocket outgoing-send monitoring only after the first three are stable.
- Preserve native behavior.
- Validate message bridge data.
- Add payload-type and tampering tests.
- Document unsupported paths.

**Exit criteria:** each API has a tested capability statement and no raw payload persistence.

### M3 — Detection and correlation

- Implement conservative PII detectors and normalization.
- Implement ephemeral keyed matching.
- Correlate field events and outgoing attempts.
- Add evidence provenance and confidence.
- Validate false positives and negative cases.

**Exit criteria:** evidence is explainable, redacted and supported by tests.

### M4 — Protection

- Monitoring mode first.
- Add warning/cancel behavior only for supported page-API paths.
- Add DNR rules only for appropriate declarative use cases.
- Add per-site settings and audit records.
- Prove blocking in controlled tests.

**Exit criteria:** no UI claim of blocking without test evidence.

### M5 — Dashboard and reports

- Build popup and extension dashboard.
- Add activity timeline, investigation details and site reports.
- Add local retention and deletion controls.
- Export sanitized reports only.
- Avoid misleading safety scores.

**Exit criteria:** users can understand evidence and limitations without seeing raw sensitive values.

### M6 — Security validation and portfolio polish

- Run all synthetic scenarios and regression tests.
- Review permissions, message boundaries, storage and logs.
- Test service-worker restarts, instrumentation tampering and unsupported payloads.
- Write threat model, privacy policy and limitations.
- Prepare README, architecture diagram and demo walkthrough.

**Exit criteria:** reproducible build, documented tests, honest capability matrix and demonstrable end-to-end scenarios.

## 11. Required documentation

Maintain these documents as the implementation evolves:

- `README.md`: setup, build, load unpacked extension, screenshots, demo and honest feature list.
- `docs/architecture.md`: components, data flow, trust boundaries and message flow.
- `docs/threat-model.md`: assets, attackers, attack surfaces, mitigations and residual risks.
- `docs/privacy-policy.md`: local processing, stored metadata, retention, deletion and no-network statement.
- `docs/detection-limitations.md`: API-by-API and payload-by-payload coverage matrix.
- `docs/test-results.md`: actual test environment, scenarios, outcomes and known failures.

Do not write documentation that claims a feature is complete before it exists and has been tested.

## 12. Definition of done

A feature is not done merely because code was generated or the UI looks correct.

A feature is done only when:

- its behavior is implemented;
- types and validation are in place;
- meaningful positive and negative tests exist;
- tests, lint, typecheck and build pass where configured;
- no raw PII is logged or persisted;
- permission and trust-boundary implications are reviewed;
- user-facing language matches verified behavior;
- limitations and test results are documented;
- the diff contains no unrelated or accidental changes.

## 13. How agents must respond

At the start of a task, provide:

- **Understanding:** what the task asks for.
- **Repository findings:** relevant existing files and behavior.
- **Plan:** small ordered implementation steps.
- **Risks:** security, privacy, compatibility and scope risks.

At completion, provide:

- **Implemented:** exact files and behavior changed.
- **Verification:** exact commands run and their actual outcomes.
- **Security/privacy review:** permissions, data handling, logs and message boundaries checked.
- **Limitations:** what remains unsupported or unverified.
- **Next step:** the single most useful next milestone.

If a requirement is ambiguous or conflicts with platform constraints, do not guess. Explain the issue and ask for a decision before making a risky change.

---

## Final instruction

Build a trustworthy, testable privacy tool—not a demo that merely looks convincing. Accuracy, privacy, transparent limitations and reproducible evidence are more important than the number of features.
