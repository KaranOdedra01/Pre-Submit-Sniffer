# 1.4.1 release verification

## Microsoft Edge Add-ons installation

Installed the [published 1.4.1 package](https://microsoftedge.microsoft.com/addons/detail/presubmit-sniffer/agobegaphggjopgjplcmgoobbljkcblm) through **Get → Add extension** in desktop Edge on Windows. Edge confirmed installation and changed the store button to **Remove**. The popup opened with monitoring inactive. In the offline Playground, adding the sample email showed a field change only. Simulating the request showed a match with delivery unknown in Monitor and a reported stop in Strict. This exercise used no website grants and did not test live network blocking or automatic updates.

The website checks now include both Edge badges, the original Microsoft artwork, the store destination in both README variants and the Edge privacy policy. The new regression test brings the release and website checks to 21. The results below describe the original release run.

## Original release checks

Local checks ran on Windows on 30 December 2026. This release adds the project credit for Karan Odedra and Vishal Nakum to the downloadable extension. The only manifest change from 1.4.0 is the version. No monitoring permissions, collection rules or retention settings changed.

| Check | Result |
| --- | --- |
| Lint, TypeScript and build | Passed. |
| Unit and component tests | 300 passed in 20 files. |
| Release and website checks | 20 passed, including creator names in the release notes, documentation and privacy policy. |
| Browser compatibility | Chrome 159.0.8154.113, Edge 159.0.4402.78 and Chromium 161.0.8219.4 passed controlled local cases and live checks on Selenium, Wikipedia and GitHub. Public forms received no test data. |
| Interface | 20 automated accessibility scans reported no violations in the tested states. The scans do not replace a screen reader trial. |
| Website | Checked layouts from 320 to 1920 pixels, reduced motion, keyboard controls, the demo, screenshot gallery, download links and update instructions. |
| Packaged extension | All five Chromium suites passed against the extracted ZIP. All 27 files matched the standalone build byte for byte. The ZIP is 622,994 bytes with SHA-256 `5ae895e3e1477ac64af43e71fc929a8c0cb09f9cd60c01d04fca913045ea238a`. |
| Dependency review | npm audit reported no known vulnerabilities. |

The setup images use a clean browser profile, local test pages and synthetic activity. The pictures of archive contents are diagrams of the release file layout. The previous verification records below refer to their respective versions.

---

# 1.4.0 release verification

Windows verification on 30 December 2026 with Node 22.18.0. The prior Store preparation record and its original release digest remain below.

| Check | Result |
| --- | --- |
| `npm run lint`, `npm run typecheck`, `npm test`, `npm run build` | Passed, including 300 tests in 20 files. |
| `npm run test:release` | 20 passed, including a new negative case for altered theme assets. |
| `node tests/compatibility.mjs chrome` and `node tests/compatibility.mjs msedge` | Chrome 159.0.8154.113 and Edge 159.0.4402.78 passed both local form scenarios, including restricted APIs and disposal. |
| `node tests/browser.mjs`, `node tests/browser-observation.mjs` and `node tests/dashboard.mjs` | Chromium 161.0.8219.4 passed the interaction and observation flows and the dashboard stress test. The picture guide, Store screenshots and sample export were refreshed with synthetic activity. |
| Visual and accessibility review | Reviewed rendered screens and ran axe-core 4.14.1 against 20 combinations of views, languages and display preferences. No violations reported with WCAG A and AA tags through 2.2 in the final scans. This does not include a screen reader trial. |
| Live smoke checks | Chrome, Edge and Chromium passed the optional live checks on Selenium, Wikipedia and the GitHub policy page. No form data was entered or submitted on public sites. |
| Website | Local browser checks passed across 19 viewport widths from 320 to 1920 pixels, including the interactive demo, animation controls, keyboard navigation, image tabs and accessibility scans at 390 and 1440 pixels. |
| `npm run release:check` | All five browser suites passed on the extracted ZIP, including the 1,000-event dashboard and storage across restarts. The 27-entry ZIP is 615,886 bytes. Its SHA-256 digest is `780373cede0af4754f29d364628b3d5718906201f402b43fd7cf85eaa0e81a18`. |
| Dependency review | npm audit reported no known vulnerabilities. |

See the [design decisions and limitations](extension-design.md). The redesigned popup and dashboard use packaged assets. The manual setup illustrations show the versioned download and archive structure.

---

# 1.3.2 Chrome Web Store preparation

Local Windows verification on 29 December 2026 with Node 22.18.0. The lint, strict TypeScript, Vitest, build and release checks passed. The packaged browser phase was interrupted and restarted with `node scripts/package-release.mjs --test` on the same final build.

| Check | Result |
| --- | --- |
| Unit and component tests | 300 passed in 20 files, including credential hints, control changes, interrupted migration, permission removal, history expiration, pause and deletion behavior. |
| Release and website checks | 17 passed. Includes Store image sizes, policy and guide checks, manifest restrictions, archive contents and repeatability. |
| Chrome 159.0.8154.113, Edge 159.0.4402.78 and Chromium 161.0.8219.4 | All three passed normal and restricted API loopback tests and optional live checks on the Selenium test form, Wikipedia and the published GitHub privacy article. Public pages received no test form submissions. The article check verifies readability of the existing public version. |
| Dependency audit | npm reported zero known vulnerabilities. A clean npm installation warned that esbuild's postinstall script has no explicit allowScripts rule. The clean build succeeded without changing script permissions. |
| Screenshots | Four 1280 × 800 Store captures, 440 × 280 tile, padded 128 × 128 icon and a four-step in-product guide. The dashboard test caught a duplicate editor after switching origins. The fix remounts site controls together and the regression test checks for one destination input and one Add rule button. |

## Verified artifact

All five packaged browser suites passed. The final ZIP contains 23 files and is 363,874 bytes. A separate clean installation and build from the Git index produced an identical archive. All entries passed CRC validation and matched the standalone extension folder byte for byte. The SHA-256 companion and the computed digest agree.

`309d16f6db325df3ab198742b2f7d77760d60473cf1c96ccd09c0559c239e44a`

## Scope and limits

- Chromium used synthetic data and isolated profiles. The main suite exercises keyboard dismissal, disclosure, credential exclusion, unmatched diagnostics, Monitor, Warn, Strict, server receipts, deletion, session reload, localization, accessible controls, reports, JSON and print output. Responsive layouts and a dashboard with 1,000 events have separate coverage.
- The observation fixture adds two synthetic host grants to a temporary copy of the manifest. It checks authorized frames, exclusion of an unapproved frame and removal of optional browser observation. Site grant revocation is tested with mocked permission events. A separate attempt to automate the optional host prompt stalled in headless Chrome. Verify native grant, denial and removal manually in a Store-installed profile.
- The restart test seeds legacy-shaped keys and values in a temporary profile and launches Chromium three times. It checks migration, global pause after a site pause and the absence of the test origins in extension storage. This is an API-level check. It cannot establish physical erasure of backups or behavior of an actual Store update.
- The [submission worksheet](web-store.md) lists the remaining publisher and account checks. The new policy must be published and verified signed out. Cross-platform CI, Store upload, review and real Store installation are separate steps.

# 1.3.1 request accuracy and history accounting

On Windows with Node 22.18.0, `npm run release:check` passed ESLint, TypeScript, 294 Vitest cases across 20 files, the production build, 16 release and website tests, and all four suites against the extracted release ZIP.

- Chromium 161.0.8219.4 verified destination and local server path for a URL starting with a nonbreaking space, native rejection of invalid fetch calls in Monitor, Warn and Strict, and locked Request handling. The first matching fetch reached the worker in 4 ms and the alert appeared within 123 ms in this run.
- Browser tests covered worker reload, stale tabs, history clearing, site permissions, authorized frames, metadata observation, localized prompts, exports and a dashboard with 1,000 records. Chrome 159.0.8154.113 and Edge 159.0.4402.78 passed the normal and restricted loopback compatibility scenarios. No public sites were tested for this patch.
- Storage tests inserted 501 field events and 501 network events. Both histories retained 500 records, with two capacity evictions and zero capture failures. A legacy total survived restart and expiry, then reset on global clearing.
- All 37 extension files in the standalone GitHub folder matched the release ZIP byte for byte. The ZIP passed its integrity check and matched its SHA-256 companion. Verification was local to Windows. Cross-platform CI and publication remain separate.

# 1.3.0 website compatibility and coverage

With Node 22.18.0, `npm run release:check` passed lint, type checking, 290 Vitest cases in 20 files, production build, 16 release and website tests, all four packaged Chromium suites and verification of 37 ZIP entries. `npm audit` found zero known vulnerabilities. In the final run the first matching fetch reached the worker in 4 ms and the alert appeared within 136 ms including polling. These are single observations.

The initial browser run left a simulated beacon override in place during a native delivery check. The corrected test verifies that pausing preserves the override and removes the fixture before checking native server delivery. Both checks passed on the full rerun.

On Windows, the controlled compatibility checks passed in Chromium 161.0.8219.4, Chrome 159.0.8154.113 and Edge 159.0.4402.78. Each browser ran a normal page and a second page with read-only XHR send, a throwing sendBeacon getter and no WebSocket constructor. On both pages the local server received the expected synthetic fetch and history recorded an email match without the value. The second page showed all three affected APIs, preserved the original XHR open method and reported unavailable checks after disposal.

The Chromium live run (`npm run test:compatibility -- chromium --live`) checked the Selenium web form, Wikipedia search and the project privacy policy on GitHub. Activation, top-frame readiness and the relevant focus or content checks passed. No form data was entered or submitted on the live sites. These spot checks do not measure detection rates on third-party sites.

# 1.2.0 detection and attribution

On Windows with Node 22.18.0 and Chromium 161.0.8219.4, `npm run release:check` passed lint, type checking, 288 Vitest cases across 20 files, production build, 16 release and website tests and all four packaged browser suites. The package verifier checked 37 ZIP entries. `npm audit` reported zero known vulnerabilities.

Across 12 synthetic payload representations, each set produced three correct matches (email, phone and card) and six correct negatives (prefixed and expired values). The 108 checks had no false positives, missed matches or unsupported inputs. This sample does not measure accuracy on arbitrary websites.

In Chromium, a mixed POST attributed a card to the body and a Base64 email to the query. Strict mode prevented the test server from receiving it. The first matching fetch in the release run reached the worker in 4 ms and the alert appeared within 120 ms including polling. These are single observations. Unit tests simulate a 1,500 ms write and check that failed writes, ambiguous pairs and permission revocation withhold browser attribution.

# 1.1.0 storage and sustained traffic

`npm run release:check` passed lint, type checking, 283 Vitest cases across 20 files, production build, 16 release and site tests, and all four packaged Chromium suites. The ZIP contained 37 files. In the final run the first matching fetch reached the worker in 9 ms and the browser test observed the first alert within 134 ms including polling. These single measurements do not establish a typical latency.

On Windows with Chromium 161.0.8219.4, two disposable profiles ran six waves of 16 simultaneous ordinary POSTs against a loopback server. Each wave waited for all 16 reports before the next wave. Both builds delivered and recorded all 96 requests. The extension UI counted 96 local storage changes that increased the network history length on 1.0.2 and six on 1.1.0. That is a 93.75% reduction for this workload. This measures history updates. It does not measure physical disk writes, CPU or memory usage.

The simulated eight-hour test used an in-memory store and 96 bursts of 20 reports at five-minute intervals. All 1,920 reports were acknowledged, 96 history writes occurred and the store retained the latest 500 records after counting 1,420 evictions. Tests also exercised clearing, pausing, failed writes and recovery, tab removal and permission revocation. A hook test delivered 100 notifications over one simulated second and counted ten refreshes after the initial load. This is a simulated workload, not an eight-hour browser soak.

# 1.0.2 security and dependency checks

Windows, Node 22.18.0, Chromium 161.0.8219.4. `npm run release:check` passed lint, type checking, the build, 16 package and site cases and four packaged browser suites on the 37-file ZIP. The first matching fetch reached the worker in 4 ms and the first alert appeared within 50 ms. The final unit rerun passed 278 cases in 20 files, including a host access change while a browser annotation was waiting on permission confirmation.

Tests cover missing, throwing and rejected storage restrictions, contradictory page evidence, invalid host patterns and previously excluded frames after worker restart and webRequest removal. The observation fixture preauthorizes two test hosts. A separate headless experiment requesting an additional host stalled at the permission step. Native host approval remains unverified.

Both `npm audit` and `npm audit --omit=dev` reported zero vulnerabilities with fflate 0.8.4, jsdom 29.1.1 and parse5 8.1.1. The lockfile passed an npm CI dry run.

# 1.0.1 evidence and deletion regressions

`npm run release:check` passed lint, type checking, 273 Vitest cases in 20 files, the production build, 15 packaging and website tests and all four packaged Chromium suites. The verified ZIP contained 37 files. The first matching fetch reached the worker in 6 ms and the first alert appeared within 59 ms in this run.

Windows, Playwright Chromium 161.0.8219.4, synthetic inputs and loopback servers. The focused protection suite passed on both local origins. The storage tests cover late field and network batches, a recreated worker store, per-origin clearing, global clearing and fresh activity.

| Scenario | Observed result |
|---|---|
| Clear while an edit is queued | No field events returned after the batch delay |
| Request with a null body override | Native POST reached the server and the inherited stream remained unverified |
| Socket connected before the matching edit | A later ping had no field match |
| Dismiss warning after 15.5 seconds | Cancellation recorded and no server receipt |
| 24 simultaneous matching Strict calls | 24 cancellations, no server receipts, 20 records and four counted omissions |
| Bodyless GET with a matching URL query | Cancelled and explained as a query match in the dashboard |

A separate manual Playwright check accepted a warning after 16 seconds. One allowed record and one server receipt were observed. The count tests cover a live document. Pending counts may be lost if the document closes before transmission to the worker.

# 1.0.0 review build

Windows `npm run release:check` passed lint, type checking, 271 Vitest cases across 20 files, production build, ten release tests and all four packaged Chromium suites. The new listing test checks the name, description, permissions, policy link, PNG sizes and RGB screenshot and tile. First matching fetch reached the worker in 7 ms and the first alert appeared within 37 ms.

The locally verified ZIP contained 37 files. After checking its SHA-256 digest and extracting it, the [live compatibility checks](compatibility.md) passed again in fresh Chrome 159.0.8154.113, Edge 159.0.4402.78 and Chromium 161.0.8219.4 profiles on Windows. Each passed one controlled loopback scenario and three read-only public-page checks. Full release automation uses Chromium. No live account or payment flow was used.

# 0.34.0 browser compatibility

Windows `npm run release:check` passed lint, type checking, 271 Vitest cases, production build, nine packaging tests and all four browser suites on the extracted 37-file ZIP. First matching fetch reached the worker in 10 ms and the first alert appeared within 47 ms.

Windows headless profiles with Chrome 159.0.8154.113, Edge 159.0.4402.78 and Playwright Chromium 161.0.8219.4 passed [the same four checks](compatibility.md) each. The public Selenium form and Wikipedia search retained focusability, the GitHub policy was readable signed out and all three pages showed active monitoring. Public pages received no test input or submissions.

Before the fix, Chrome received the loopback server's response but the expected email match never appeared for `autocomplete="email webauthn"`. After the fix, all three browsers reported an observed email match, exactly one receipt and no synthetic address in history. Unit tests exclude password controls, username and one-time-code hints. These checks do not exercise authentication.

# 0.33.0 release comparison

Windows, Chromium 161.0.8219.4. `npm run release:check` passed lint, type checking, 270 Vitest tests across 20 files, production build, nine package tests and three browser suites using the extracted 37-file ZIP. The first matching fetch reached the worker in 7 ms and the first alert appeared within 32 ms. The browser checks included worker recovery, authorized cross-origin monitoring, storage privacy and a 1,000-event dashboard.

The package fixture produced identical archives with LF, CRLF and repeated CR before LF in the affected documents. The tests compare packaged JavaScript and PNG samples against their input bytes. Negative fixtures exercise unexpected manifest capabilities, extra scripts, event handlers, redirects, forms and alternate image sources. The hosted comparison job checks the actual Windows and Linux archives for each commit.

# 0.32.0 detection benchmark

Windows, Chromium 161.0.8219.4. `npm run release:check` passed lint, type checking, 270 Vitest tests, production build, six packaging tests and all three browser suites on the extracted 37-file archive. First matching fetch reached the worker in 6 ms and the first alert appeared within 31 ms.

The Vitest matrix in `tests/matching.test.ts` exercises email, phone and Luhn-valid card candidates with 12 representations. Each row checks three current matches, three prefixed nonmatches and three expired nonmatches. Run `npm test -- tests/matching.test.ts` to reproduce.

| Representations | True positives | True negatives | False positives | False negatives | Unverified |
| --- | ---: | ---: | ---: | ---: | ---: |
| JSON, encoded form, URLSearchParams, FormData | 12 | 24 | 0 | 0 | 0 |
| Nested JSON in each of the three form representations | 9 | 18 | 0 | 0 | 0 |
| Base64 plain, JSON object and JSON string | 9 | 18 | 0 | 0 | 0 |
| Query plain and Base64 JSON string | 6 | 12 | 0 | 0 | 0 |

These are controlled scalar comparisons, not field accuracy or site coverage estimates. Separate cases expect an unverified result for malformed decoded JSON and for a combined 257 nodes across body and query. They also cover accounting punctuation, invalid padding, JSON keys and double encoding.

# 0.31.0 iframe readiness and reliability

Windows, Node 22, Chromium 161.0.8219.4. Repeated child-frame navigation reproduced a missing registration. Diagnostic runs showed a tab-wide loading event and loss of parent readiness while both isolated monitors were live. After the cleanup fix, four consecutive standalone runs passed with three child navigations each. The fixture verifies a new document in the same frame, top-document continuity, document-targeted hook health, saved edits, browser correlation and permission removal.

`npm run release:check` passed locally. Lint, type checking, 263 Vitest tests in 20 files, production build, six package tests and all three browser suites passed. Eleven new unit cases cover pending registration races, sibling and replacement safety, revoked access, missing scripting capabilities, transient transport failures, explicit denial, malformed replies and bounded retries. The first matching fetch reached the worker in 7 ms and the first alert appeared within 71 ms. The release ZIP contained 37 verified files.

# 0.30.0 release verification

Windows, Node 22.18.0, Chromium 161.0.8219.4. `npm run release:check` passed with `PSS_STORE_CAPTURE=1`. Lint, type checking, 252 Vitest cases across 20 files, the production build and six Node package tests passed. The latter cover repeatable ZIP output, root manifest, versions, permissions, entry points, forbidden files, missing resources and invalid HTML references.

All three Chromium suites passed against the extracted ZIP, including server receipts, supported cancellations, storage scans, reload, worker recovery, cross-origin observation and 1,000-event rendering. The first fetch reached the worker in 9 ms and the first alert appeared within 40 ms on this run. A 1280×800 store screenshot was captured from synthetic data.

`npm run package:zip` and `npm run package:github` passed. The ZIP and standalone extension matched across all 37 files. PowerShell independently verified the ZIP SHA-256 digest. This local run does not certify store approval or hosted CI.

# 0.29.0 onboarding, activation and troubleshooting

Windows, Node 22.18.0, Chromium 161.0.8219.4. `npm run typecheck`, `npm run lint`, `npm test` and `npm run build` passed. Vitest reported 252 passing tests in 20 files. The eight new cases cover redacted retry, paused status, delayed persistent readiness, origin changes, queue overflow, reduced coverage, recording failures and unexpected health replies. Permission denial and match-pattern assertions were also expanded.

All three suites in `npm run test:browser` passed. Chromium checked onboarding, status rechecks before and after activation, tamper feedback, reload and worker recovery, cross-origin observation and the 1,000-event dashboard. The first fetch reached the worker in 7 ms and the alert appeared within 37 ms on this run. The persistent permission transition tests used mocked adapters. The final rebuild matched all 35 browser-tested files by path and SHA-256.

# 0.28.0 protection controls and decision history

Windows, Node 22.18.0, Chromium 161.0.8219.4. `npm run lint`, `npm run typecheck`, `npm test` and `npm run build` passed. Vitest reported 244 passing tests in 20 files. Coverage includes conflicting and duplicate normalized origins, unsupported WebSocket overrides, reset confirmation and cancellation, and scoped decision history.

Browser checks verified warning method, origin, localized one-call guidance and omission of the synthetic field value and path. Server checks covered allowed and cancelled requests. The first matching fetch reached the worker in 8 ms and the alert appeared within 40 ms in this run.

An initial run crossed midnight and the weekly test incorrectly expected all 17 attempts on one date. It now verifies each of seven calendar days against saved timestamps and retains the fixed weekly totals. The rerun passed those checks.

All three suites in `npm run test:browser` passed on the final build. The 1,000-record dashboard fixture showed 125 reported decisions, kept the original rule on a conflicting add, required confirmation to reset it and exposed an XHR destination in the rule list.

# 0.27.0 website reports and exports

Windows, Node 22.18.0, Chromium 161.0.8219.4. `npm run lint`, `npm run typecheck`, `npm test` and `npm run build` passed. Vitest reported 243 passing tests in 20 files. Five new tests cover interval boundaries, unknown destinations, ranking, excluded post-submit routes, invalid or empty ranges and retention-clipped local dates.

The first browser run exposed a post-submit payment origin in the new website ranking. Restricting that ranking to before-submit matches fixed the regression. The original exclusion assertion passed on rerun alongside the comparison of 17 attempts, eight before-submit matches, mobile layout, printing and PDF generation. The filtered export retained four attempts. Daily-only preview and JSON omitted the comparison. The first matching fetch reached the worker in 6 ms and the alert appeared within 32 ms in this synthetic run.

All three suites in `npm run test:browser` passed on the final build. From 1,000 synthetic records, the dashboard preview ranked five destinations and the filtered JSON comparison covered exactly the 125 selected fetch attempts and their destinations. The export contained no event, tab, frame, edit or field IDs.

# 0.26.0 investigation details

Windows, Node 22.18.0, Chromium 161.0.8219.4. `npm run typecheck`, `npm run lint`, `npm run build` and `npm test` passed. Vitest reported **223 tests in 19 files**. Four new tests cover explicit edit references, chronological order, confidence explanations and the browser metadata filter.

The edit tests accept an age of 14,999 ms and reject 15,000 ms, future edits, unrelated IDs, other tabs, frames or origins, wrong categories, password inputs and script reads. Two linked edits produce three dated steps including the request report. Adding the Chrome marker contributes no extra timestamp. The confidence tests distinguish missing references, wrapper tampering, a page-reported stop and no reported match.

All three `npm run test:browser` suites passed on the final build. The observation suite checked a saved two-step investigation after worker restarts and permission removal, including the Chrome marker, field support and absence of synthetic values, paths and queries. The dashboard suite checked the timeline heading and a single request step for an older record without an edit link in 1,000 events. Overflow checks passed at 320 px in English, Hindi and Gujarati and at 375, 768 and 1280 px in English with larger text, dark mode and advanced details.

The first matching fetch reached the worker in 8 ms and the first alert appeared within 43 ms on the final build. These are individual synthetic measurements, excluding the browser correlation interval.

# 0.25.0 dashboard and large histories

`npm run test:browser` passed all three suites on the final build, including the main regression suite, browser observation and the full-history dashboard. The first matching fetch reached the worker in 7 ms and the first alert appeared within 41 ms in this run. These timings exclude the separate browser correlation interval.

Windows, Node 22.18.0 and Chromium 161.0.8219.4. `npm run typecheck`, `npm run lint`, `npm run build` and `npm test` passed. Vitest reported 219 passing tests in 19 files. Tests included clamping a page after history shrinks, filter reset, handling older events without outcome evidence and keeping saved data in its original order.

`node tests/dashboard.mjs` loaded the built extension in a disposable profile and seeded 500 synthetic field events and 500 network attempts. No live site or personal data was used.

| Check | Observed result |
| --- | --- |
| Initial render | 25 activity rows, 12 destinations and 12 rule editors when a website was selected |
| Keyboard navigation | First Tab revealed the skip control. Enter focused the activity feed. Keyboard paging retained focus and page 40 displayed records 976–1,000. |
| Request filters | XHR with a reported stop produced zero rows. Fetch with a reported stop selected 125 records. |
| Export from page two | Detailed JSON contained all 125 filtered fetch reports and the selected outcome. |
| Removed destination | Empty activity until reset. Reset restored the 500 remaining field events. |
| Responsive layout | No horizontal overflow in the document or tested activity controls at widths of 320, 375, 768 and 1,280 CSS pixels. English, Hindi and Gujarati were checked at 320 pixels with large text, dark mode, advanced details and long destinations. |

These checks measure mounted item counts and browser behavior. They do not benchmark frame rates or establish compatibility with specific screen readers or physical mobile devices.

# 0.24.0 performance and long-session regressions

`npm run typecheck`, `npm run lint`, `npm test`, `npm run build` and `npm run test:browser` passed. Both Chromium suites completed. The first matching fetch reached the worker in 7 ms and the first alert appeared within 39 ms in this run. These are individual observations, with browser correlation timing excluded.

In one synchronous burst, all 80 ordinary POSTs reached the loopback server and returned HTTP 200. The monitor retained 16 ordinary reports and omitted 64. The immediately following matching fetch returned AbortError in Strict mode, produced one retained cancellation and generated no server hit. The synthetic storage scan, worker recovery and authorized cross-origin checks also passed.

Windows, Node 22.18.0, Chromium 161.0.8219.4. Vitest passed 216 tests in 19 files. The following checks measure bounded work and retained records using synthetic fixtures.

| Test | Observed result |
| --- | --- |
| Shadow root churn | 100 attach, move and detach cycles with two nested roots. All 201 registrations including the document were released by teardown. |
| Simulated long session | 1,440 reports accepted over 1,440 simulated minutes after burst recovery. The wrapper warning remained visible to the health check. |
| Bridge saturation | After synchronous transport failures, a burst of 500 ordinary reports and 10 matches admitted 16 ordinary reports and 4 matches. A separate window admitted 108 ordinary reports and still accepted a match. |
| Browser readiness | 100 simultaneous requests in one document and one in another used two readiness lookups. A subsequent request performed a fresh lookup. |
| Browser overload | 1,000 simultaneous observations triggered the pending limit, invalidated incomplete work and left no comparison timers. A new pair correlated after cooldown. |
| History eviction | A 400-event batch with 4,000 synthetic grants evicted more than 250 events with at most six whole-state serializations. The retained suffix fit the 1 MiB budget and adding back one older record exceeded it. |

The previous eviction loop serialized a complete state after each removal. The regression checks serialization count and exact FIFO retention. Simulated time and observer cleanup counts do not measure real browser heap usage or prove stability over a full day of browsing.

# 0.23.0 payload inspection and request evidence

`npm run test:browser` passed the main extension and browser observation suites. In Strict mode, the loopback server received zero of one matching fetch with a card inside form-encoded JSON. The wrapper returned AbortError. All three lookalikes and both incomplete bodies returned HTTP 200. The malformed and oversized bodies were both marked uninspected and unverified. XHR GET with a supplied card argument reported zero body bytes and no match. The local storage scan excluded the synthetic card, email and phone values.

The first matching fetch reached the worker in 8 ms and the first alert appeared within 61 ms in this run. These timings exclude the separate browser correlation interval. The existing authorized-frame and worker-restart regressions also passed.

Windows, Node 22.18.0, Chromium 161.0.8219.4. `npm run typecheck`, `npm run lint`, `npm run build` and `npm test` passed. Vitest reported 213 tests in 19 files.

The matcher benchmark used synthetic email, phone and card values. Each representation had three eligible matches, three prefixed negatives and three expired negatives. These controlled samples do not estimate real-world accuracy.

| Body representation | True positives | True negatives | False positives | False negatives | Uninspected |
| --- | ---: | ---: | ---: | ---: | ---: |
| JSON | 3 | 6 | 0 | 0 | 0 |
| Form-encoded string | 3 | 6 | 0 | 0 | 0 |
| URLSearchParams | 3 | 6 | 0 | 0 | 0 |
| FormData | 3 | 6 | 0 | 0 | 0 |
| JSON inside form-encoded text | 3 | 6 | 0 | 0 | 0 |
| JSON inside URLSearchParams | 3 | 6 | 0 | 0 | 0 |
| JSON inside FormData | 3 | 6 | 0 | 0 | 0 |

Separate tests covered shared traversal limits, malformed nested data, key-only values, negative and decimal lookalikes, pasted URLs, grouped phone numbers and five incomplete inspection states. The activity view was tested with separate page-match and browser-metadata explanations.

# 0.22.0 coverage and worker recovery

`npm run test:browser` passed both the unpacked extension regression suite and the observation fixture. In the existing suite the first matching fetch reached the worker in 7 ms and the alert appeared within 34 ms. These single-run timings exclude the browser correlation interval.

Windows, Node 22.18.0 and Chromium 161.0.8219.4. `npm run typecheck`, `npm run lint`, `npm run build` and `npm test` passed. Vitest reported 202 passing tests in 19 files. Tests covered unavailable and failed listener registration, repair, repeated checks, unauthorized diagnostic requests, denial, activation readiness and removal feedback.

`node tests/browser-observation.mjs` passed with a temporary Chromium profile. The test copy preauthorized two loopback-backed synthetic hosts. The dashboard requested and removed optional webRequest using the real browser API. The test restarted Chromium after the grant, so immediate event delivery after first grant remains unverified. Native host permission prompts were outside this fixture.

| Check | Observed outcome |
| --- | --- |
| Before first request | Permission off before grant, registered and waiting after browser restart |
| Parent and child fetch | 2 of 2 matches annotated, dashboard reported receipt |
| Forced worker shutdown | New worker start time, first child XHR and beacon both annotated without a manual status check |
| Child navigation | Replacement document ready and subsequent fetch annotated |
| Second worker shutdown | Recheck showed waiting, all 5 saved annotations retained |
| Revocation | Next child attempt saved without annotation, recheck left permission off |
| Saved coverage after revocation | 5 of 6 overall, 4 of 5 child, 1 of 1 parent, 0 of 5 child attempts uninspected |

The synthetic email, path, query marker and unauthorized sibling origin were absent from local storage. These checks cover subsequent calls after restart. An unresolved comparison can still be lost at shutdown.

# 0.21.0 optional browser observation

`npm run test:browser` passed both the existing unpacked-extension suite and the observation fixture. The first matching fetch reached the worker in 7 ms and the alert appeared within 46 ms in the existing suite. These timings exclude the separate browser correlation interval.

Windows, Node 22.18.0 and Chromium 161.0.8219.4. Type checking, lint, build and 200 Vitest tests across 19 files passed. The correlation tests cover both arrival orders, duplicate candidates on either side, stale and mismatched scope, forged annotations, cancellation, pause, revocation and deletion.

The focused Playwright test used an isolated copy of dist with only two synthetic HTTP origins preauthorized and a third left unauthorized. All three names resolved to the loopback server. The test verified the shipping manifest before adding those fixture grants. The native host approval prompt was outside this test. The dashboard requested and removed the real optional webRequest permission.

In a fresh profile the first grant succeeded but yielded no browser events. Reloading the extension alone did not resolve this in a separate probe. A full Chromium restart with the grant retained enabled observation.

| Synthetic case | Annotated / expected |
| --- | ---: |
| Parent fetch | 1 / 1 |
| Authorized cross-origin child fetch before and after child navigation | 2 / 2 |
| Child XMLHttpRequest | 1 / 1 |
| Child sendBeacon | 1 / 1 |

The unauthorized sibling produced no history. A child fetch after revocation still produced a page report and no additional browser annotation. A storage scan excluded the synthetic email, path, query marker and unauthorized host. These checks establish compatible metadata in controlled cases. They do not measure server delivery or real-world accuracy.

# 0.20.0 detection and frame attribution

Windows, Node 22.18.0 and Chromium 161.0.8219.4. `npm run lint`, `npm run typecheck`, `npm test` (196 tests in 19 files), `npm run build` and `npm run test:browser` passed. The browser used the unpacked dist build in a temporary profile. The first matching fetch reached the worker in 11 ms and the first alert appeared in 81 ms in this run.

## Synthetic matcher benchmark

Each representation had three whole-value matches, three prefixed negatives and three expired candidates. Tests used one synthetic email, phone number and Luhn-valid card number. These are deterministic matcher cases, not estimates of real-world accuracy.

| Representation | True positives | True negatives | False positives | False negatives | Uninspected |
| --- | ---: | ---: | ---: | ---: | ---: |
| Nested JSON strings | 3 | 6 | 0 | 0 | 0 |
| Form-encoded string | 3 | 6 | 0 | 0 | 0 |
| URLSearchParams | 3 | 6 | 0 | 0 | 0 |
| FormData strings | 3 | 6 | 0 | 0 | 0 |

Separate negative tests verified that over-budget collections return an unverified result. In Chromium, the four initial positive attempts used fetch JSON, XHR URLSearchParams, beacon FormData and WebSocket text. All four matched and reached loopback. Of six additional fetch attempts, four were unverified and none reported a match. The six included a Base64 string, Blob, binary data, unrelated text, a Request body and a body accessor.

## Attribution checks

Chromium verified a single Strict cancellation for a three-category JSON body. The server received no mixed request and did receive the prefixed negative control. The report prioritized card data, linked card and phone input events, and left the duplicate email attribution ambiguous. Storage scans excluded the synthetic values. The browser also checked the API summary, temporary iframe exclusion, earlier protection and privacy regressions, worker recovery and extension reload.

Worker and session tests with mocked Chrome permissions covered granted child origins, same-origin temporary denial, document replacement, delayed stops, sibling isolation, permission revocation, site pause and readiness after worker reconstruction. A separate disposable Chromium probe left the optional grant prompt pending. The positive persistent cross-origin path was unverified in 0.20.0. No host permissions were added.

# 0.19.0 privacy and trust boundaries

Windows, Node 22.18.0 and Chromium 161.0.8219.4. `npm run lint`, `npm run typecheck`, `npm test` (184 tests in 19 files), `npm run build` and `npm run test:browser` passed. Chromium loaded the unpacked dist extension in a disposable profile. The first matching fetch reached the worker in 11 ms and the first alert appeared in 64 ms in the final run. These are single observations.

| Check | Result |
| --- | --- |
| Storage boundary | An isolated script could not read local history or obtain it by messaging. Its preferences response excluded history. Live settings, rules, alerts and translations continued to work. |
| Consent recovery | Corrupting history paused monitoring, preserved a paused site and displayed the recovery notice. The active Strict monitor stopped, a subsequent fixture reached the loopback server and no network record appeared. |
| Synthetic evidence | A scripted edit, change and plausible page match without a trusted edit produced no field or network records. Unit tests covered policy conflicts, duplicate sequence numbers, the reporting limit and dropped writes. |
| Reduced report | The preview omitted site and tracker labels. Downloaded JSON kept daily counts and totals while omitting origins, tracker names, detailed events, time zone and generation time. The existing full PDF and JSON checks passed. |
| Existing behavior | The 0.18.0 protection regressions, local and session storage canary scans, service worker recovery, extension reload and dashboard checks passed. |

The suite uses synthetic fixtures. It does not prove the authenticity of page reports, measure attacker resistance, or establish performance across arbitrary websites.

# 0.18.0 protection correctness

Windows, Node 22.18.0 and Chromium 161.0.8219.4. `npm run lint`, `npm run typecheck`, `npm test` (179 tests across 18 files), `npm run build` and `npm run test:browser` passed. The browser suite loaded the unpacked dist build. The first matching fetch reached the worker in 8 ms and the alert appeared in 60 ms in this run.

The new loopback tests ran after extension reload and fresh activation. They checked stored metadata, browser results and server receipts.

| Scenario | Observed result |
| --- | --- |
| Strict fetch after WebSocket wrapper replacement | Coverage warning appeared. Matching fetch rejected with AbortError, no server receipt, no fetch tamper flag. |
| Standalone edit after another form submitted | Matching fetch cancelled. A subsequent unrelated submission also preserved the standalone candidate. |
| Open shadow form | Early matching fetch cancelled. After a trusted, default-prevented submit the matching body reached the server and the report showed submit_seen with no match. |
| Failed XHR reopen | Native SyntaxError preserved. The original POST destination matched the browser response and receipt. Sending during the OPENED callback also succeeded. |
| FormData and URLSearchParams with customized values methods | Both POSTs returned HTTP 200. Neither override ran and both original parameters were preserved. |

The existing replacement test now forwards through the changed fetch wrapper to check its own degraded evidence. These controlled cases do not establish protection against hostile pages or across all browser versions.

# 0.17.1 illustrated setup guide

Windows and Chrome for Testing 161.0.8219.4. npm run package:github (including npm run build), npm run lint, npm run typecheck, npm test (176 tests across 18 files) and npm run test:browser passed. The browser suite ran against the packaged extension. It followed the guide link, verified that all 18 screenshots loaded and checked 18 visible captions in each language at 375 px without horizontal overflow. The GitHub bundle had 26 working local references and the release ZIP matched all 36 staged extension files.

The screenshot example for Download ZIP uses GitHub's public docs repository. Windows File Explorer shows the selected folder and manifest. The browser harness loads the directory programmatically and does not automate the native folder selection dialog. No repository was published.

# 0.17.0 GitHub distribution

Windows and Chrome for Testing 161.0.8219.4. npm run package:github (includes npm run build), npm run lint, npm run typecheck, npm test (176 tests in 18 files) and npm run test:browser passed. The browser suite used PSS_TEST_EXTENSION pointing to the extension directory of a locally zipped and extracted GitHub upload folder. The test opened the new offline practice shortcut and checked all three welcome translations. Monitoring, cancellation, alerts, reports, exports, clearing and reload checks passed. No public GitHub upload was performed.

All 24 upload files matched after extraction. Eight local documentation references resolved. The standalone release ZIP contains 16 build files and a third-party notice. All 17 entries matched the staged extension. Manifest permissions were unchanged from 0.16.0.

# 0.16.0 security and performance review

Windows, Chrome for Testing 161.0.8219.4. npm run lint, npm run typecheck, npm test (176 tests across 18 files), npm run build and npm run test:browser passed. Synthetic Chrome checks included four API matches and receipts, server verification for supported cancellations and allowance, synthetic value scans in local storage, export filtering, retention, clearing, extension reload and worker recovery. The first fetch reached the worker in 5 ms and the first alert appeared in 41 ms in this run. These single observations are not guarantees.

See the [review](review-0.16.md) for storage call counts, validation changes, dependency checks and remaining risks.

# 0.15.0 built-in testing playground

Windows with Chrome for Testing 161.0.8219.4. npm run lint, npm run typecheck, npm test (172 tests across 17 files), npm run build and npm run test:browser passed. Component tests exercised Warn choices, switching modes and resetting examples in English, Hindi and Gujarati.

The popup page ran all six synthetic scenarios. Strict displayed stops for both early matches and none for the other four cases. Warn allowed either decision. The popup emitted zero observed page requests during practice and chrome.storage.local was identical before and after. The dashboard showed the tracker label and both addresses without horizontal overflow or splitting at 375 px with dark mode and larger text. The playground simulates results. Separate local fixture tests verified supported fetch cancellations and allowance.

# 0.14.0 interactive privacy lessons

Windows and Chrome for Testing 161.0.8219.4. npm run lint, npm run typecheck, npm test (169 tests across 16 files), npm run build and npm run test:browser passed. Component tests checked repeated errors, first-try scores of zero and four, replay and dismissal in English, Hindi and Gujarati.

Chrome opened and dismissed the popup lessons in all three languages, then completed four English scenarios in the dashboard. The run checked incorrect-answer feedback, a score of three out of four, review topic, restart, 375 px width with larger text and dark mode, and unchanged field and request histories. The examples simulate evidence only. Monitoring scripts and service worker matched the previous build byte for byte.

# 0.13.0 downloadable privacy reports

Windows, Chrome for Testing 161.0.8219.4. npm run lint, npm run typecheck, npm test (166 tests in 15 files), npm run build and npm run test:browser passed. Unit tests cover inclusive local dates, retention, future timestamps, identifiers, unknown destinations and disabled empty exports in three languages.

Chrome downloaded detailed and summary JSON. The filtered summary had four attempts, two matches and three services, excluding the other website, lookalike and synthetic form values. The preview fit a 375 px viewport. An initial print check found controls visible. After correcting the CSS, Chrome hid them and generated a single-page A4 sample using Playwright PDF output. The native Save dialog was not automated.

# 0.12.0 known tracker identification

Windows and Chrome for Testing 161.0.8219.4. npm run lint, npm run typecheck, npm test (161 tests across 15 files), npm run build and npm run test:browser passed. The dashboard filter, site report, flow map, weekly labels, English, Hindi and Gujarati switching, and 375 px layout passed in Chrome. Tracker tests covered 19 listed origins across eight providers and 17 unknown, malformed, lookalike or unrelated inputs. An alert test checked that a listed address alone does not produce an alert and that the label updates with the latest matching destination.

The Chrome scenario adds synthetic destination metadata in a temporary profile, without contacting the listed services. The selected website had four listed attempts across three services and one unlisted lookalike. Two attempts to Google Analytics included one before-submit match. The test also checks that the other site's Mixpanel entry stays outside the selected site's results. This measures the sample cases only.

# 0.11.0 multilingual interface

Windows and Chrome for Testing 161.0.8219.4. npm run lint, npm run typecheck, npm test (124 tests in 14 files), npm run build and npm run test:browser passed. Catalog checks covered 383 English keys with Hindi and Gujarati entries, fallback behavior and address preservation. These checks do not assess translation quality.

Chrome switched the guide, popup and dashboard among English, Hindi and Gujarati. It checked synchronization across windows, persistence on reload, site report counts, weekly rows, 375 px width and the unchanged source address. The synthetic Hindi warning was dismissed and the Gujarati warning was accepted. Local server receipts confirmed both outcomes. The existing alert, privacy, export, deletion and reload scenarios passed.

# 0.10.0 weekly privacy summary

Windows and Chrome for Testing 161.0.8219.4. npm run lint, npm run typecheck, npm test (119 tests in 13 files), npm run build and npm run test:browser passed.

The Chrome scenario recorded one day of synthetic activity with 17 attempts, 8 matches, 2 reported stops and 5 script reads. It verified the seven daily rows, changing the chart, ranked destination visibility, hidden email and password values, the default 24-hour setting, opting into 168 hours, shortening retention, 375 px width and clearing the summary. Automated date tests used synthetic timestamps across New Year, including out-of-range and future records, a read-only day, unknown destinations, and a six-day-old request pruned after shortening retention. The browser did not run for seven elapsed days.

# 0.9.0 script activity

Windows and Chrome for Testing 161.0.8219.4. npm run lint, npm run typecheck, npm test (116 tests in 13 files), npm run build and npm run test:browser passed. Before a supported email edit, a fabricated signal produced no read. The edit itself produced no read. Two consecutive reads produced one email report with zero network events and an empty badge. Phone and dynamic card reads were also observed. No password read was reported. Chrome verified the dashboard filter, no request priorities on these rows, storage canaries, reload and existing API scenarios.

Unit tests covered read and write behavior, repeated access, expiry, submit, removal, password exclusion, custom properties, disposal and metadata validation. The tests used synthetic fields and do not measure detection rates on other sites.

# 0.8.1 extension reload fix

Chrome for Testing 161.0.8219.4 on Windows. An active tab stayed open during an extension reload. Entering a synthetic email in the old tab then refreshing it reproduced one uncaught extension context invalidation in the field monitor on 0.8.0. The focused check reported zero exceptions after the fix. The browser suite now monitors uncaught exceptions in that tab and checks that the old input adds no history to the reloaded extension.

npm run lint, npm run typecheck, npm test (107 tests across 12 files), npm run build and npm run test:browser passed. Unit tests exercise synchronous send failures during both timer delivery and page hide. A tab refresh and reactivation may still be needed to resume monitoring.

# 0.8.0 privacy risk indicators

Windows and Chrome for Testing 161.0.8219.4. npm run lint, npm run typecheck, npm test (105 tests in 12 files), npm run build and npm run test:browser passed. Synthetic tests cover same-address card and phone matches, different addresses, reported stops and allowance, changed wrappers, unreadable bodies, unknown destinations, missing evidence and unrelated post-submit requests.

Chrome showed 1 Review first, 7 Review, 5 Limited checks and 4 No match seen across 17 attempts. The different address was a WebSocket on the same local host using another protocol. All four filters, the expanded reason, clearing the filter, popup label, flow details and report counts passed. The scenario also checked storage, reload, mobile width and PDF generation. The labels indicate what to review. They do not measure real-world harm.

# 0.7.0 visual data flow map

Windows, Chrome for Testing 161.0.8219.4. npm run lint, npm run typecheck, npm test (99 tests in 12 files), npm run build and npm run test:browser passed. Unit tests covered shared destinations across sites, repeated attempts, unknown addresses, uncertain matches, empty history and submitted requests.

Chrome showed 8 before-submit matches across 2 routes. Opening the first route showed 7 attempts including 2 reported stops. All attempts showed 17 requests and included the payment destination excluded by the default filter. Synthetic values were absent from the map text. The dashboard fit a 375 px viewport. Existing alert, report, storage and reload scenarios passed.

# 0.6.0 website privacy reports

Windows and Chrome for Testing 161.0.8219.4. npm run lint, npm run typecheck, npm test (96 tests in 12 files), npm run build and npm run test:browser passed. Unit tests cover multiple source ports, combining tabs, uncertain matches, unknown destinations, submitted and unreadable requests, empty history and field activity alone.

The local Chrome scenario showed 17 attempts, 8 matches (7 email and 1 phone), 2 reported stops, 2 allowed, 4 seen only and 5 attempts that could not be fully checked. The report excluded the synthetic values and the payment address used after submit. Checks covered the popup shortcut, switching views within a tab, site selection, print layout with controls hidden, A4 PDF generation, 375 px width and returning to scoped activity. The native print dialog and physical printing were not automated.

# 0.5.0 real-time alerts

Windows and Chrome for Testing 161.0.8219.4. npm run lint, npm run typecheck, npm test (92 tests across 12 files), npm run build and npm run test:browser passed. The first synthetic email alert was found in Chrome's accessibility tree within 32 ms of starting the test call in the final run. This is one local observation, not a latency guarantee.

Chrome checks covered the target origin, hidden email/password/path canaries, preserved typing focus, opening and closing details, dismissing a message, a burst of four matching API attempts, an unrelated request sequence, explicit submit, muted reporting with continued history, and allowed and cancelled calls. Unit tests covered a 12-second timeout with simulated time, unverified details, grouping and cleanup. The existing storage, export, worker restart and extension reload scenarios passed.

## 0.4.0 interface verification

Windows and Chrome for Testing 161.0.8219.4. npm run lint, npm run typecheck, npm test (89 tests, 11 files), npm run build and npm run test:browser passed. Chrome loaded the unpacked package with the custom icons. The suite walked through the guide, exercised the offline demo and simulated cancellation, checked zero initial badge text and server hits, checked the match count after real local calls and checked badge clearing after history deletion.

The suite checked simple and advanced rows, dark mode and text size across windows, persisted view on reload, reduced motion, a 375-pixel viewport without page overflow, site filters, report export, worker restart, extension reload and the existing synthetic network scenarios. Screenshots in this directory show synthetic records. These checks do not constitute a full accessibility audit.

## 0.3.0 dashboard and popup verification

On Windows with Chrome for Testing 161.0.8219.4, npm run lint, npm run typecheck, npm test (88 tests in 11 files), npm run build and npm run test:browser passed. The browser run verified the popup link selects the site, the report fits a 375 px viewport without horizontal page scrolling, destination and activity filters work, details open, JSON export and deletion work, and worker restart and extension reload preserve expected settings. Existing synthetic monitoring and cancellation checks also passed.

In a separate local demo run, four field actions without a request produced the no-match summary. The synthetic email produced a match from port 3000 to port 3001. The receiver count increased in Monitor, stayed unchanged in Strict, and explicit submission still worked. See [matched](demo-match.png) and [unmatched](no-match.png) screenshots. Page reports alone cannot verify arrival.

## Earlier release verification for 0.2.0

Windows, Node 22.18.0, Vite 7.3.8, Vitest 4.1.12 and Chrome for Testing 161.0.8219.4 through Playwright. A fresh headless profile enabled Developer mode and loaded the unmodified dist folder. Tests used two loopback origins. No personal browser profile or external form service was used.

| Command | Result |
| --- | --- |
| npm run lint | Passed, no warnings |
| npm run typecheck | Passed |
| npm test | 85 tests across 10 files passed |
| npm run build | Passed |
| npm run test:browser | Passed including actual worker termination and extension reload |

## Synthetic browser run

| Scenario | Result |
| --- | --- |
| Read alone and forged cancellation in Monitor | Zero API records before first actual request |
| Early fetch with nested JSON | Email matched. Server received the call. First worker timestamp was 4 ms after the test began this call, a single observation |
| XHR on blur, URLSearchParams | Formatted synthetic Indian phone matched and request arrived |
| Beacon with FormData | Email matched and request arrived |
| Outgoing WebSocket text | Email matched and local socket received data |
| Base64 and unrelated text | No match. Base64 is a known missed encoded positive |
| Blob, typed array, Request carrying a body and body accessor | All four unverified. Fetch completed and the accessor ran once |
| Strict and Warn | 2 of 2 intended cancellations returned AbortError with zero corresponding server hits. Accepted warning reached the server |
| Destination override | Allow in Strict reached the server |
| Multiple forms, explicit submit, payment-style cross-origin call | Post-submit requests allowed. No pre-submit match for either, including the test card payment |
| Cross-origin iframe | Request reached the second server without a corresponding top-frame report |
| Dynamic open and closed shadow controls | Open input recorded, closed control supplied no additional shadow input event |
| Replaced fetch | Coverage warning and tamper flag on subsequent beacon |
| Site pause | Beacon reached server without adding a record |
| Storage and export | Local and session stores passed synthetic canary scan. Downloaded JSON excluded test email and password |
| Worker cold start, reload, deletion | Worker startup time changed and history remained accessible. Dashboard changed retention to one hour and cleared history. Both persisted after extension reload |

17 page API records, all attributed to the expected top frame and page origin. Eight intended supported positives matched, including cancellations and the allow override. No unexpected matches among the nine other records. Four of 17 had unreadable or unsupported bodies. Five of 17 were unverified including the tamper case. No unexpected failure of the exercised native calls. These are fixture counts, not field performance estimates.

An early browser harness without Developer mode left the extension disabled after reload. Enabling Developer mode in the isolated test profile resolved it. The demo HTTP GET and POST endpoints also passed a separate loopback smoke check. Other Chrome versions, real sites, persistent cross-frame injection and native network-level blocking were not verified in this run.

---

## Historical M1 verification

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
