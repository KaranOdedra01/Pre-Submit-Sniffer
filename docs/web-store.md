# Chrome Web Store review materials

For 1.3.1, select Pre-Submit-Sniffer-1.3.1.zip with manifest.json at its root. Review the new history counters and the unchanged permissions before submission.

This is a review worksheet. No publication or approval is implied.

## Submission fields

- **Package** — Use the verified inner ZIP from [the release procedure](github-publishing.md). Store artwork, instructions and checksums stay outside the upload.
- **Privacy policy** — https://github.com/KaranOdedra01/Pre-Submit-Sniffer/blob/main/docs/privacy-policy.md
- **Support** — [Project issues](https://github.com/KaranOdedra01/Pre-Submit-Sniffer/issues). Use synthetic examples only. Never request personal reports or browsing data.
- **Suggested category** — Privacy & Security. The listing here is English. The interface also supports Hindi and Gujarati.
- **Artwork** — [128×128 icon](../extension/public/icons/icon-128.png), [1280×800 dashboard screenshot](store/dashboard.png) and [440×280 promotional tile](store/tile.png). The screenshot uses local synthetic activity.

## Proposed listing

**Pre-Submit Sniffer**

See when supported requests match recent form input before submission. Review evidence locally and optionally stop eligible calls.

Activate the extension on a website before typing. Open the dashboard to inspect field categories, request methods, destination origins and the limits of each report. Try simulated examples in the offline playground. Monitoring is the default. Warn and Strict can interrupt supported fetch, XHR and sendBeacon calls. WebSocket messages are observation only.

A field read alone cannot establish transmission. Page scripts can interfere with monitoring. Browser metadata cannot verify a request body or prove receipt. Pre-Submit Sniffer cannot see server-side forwarding. Use the privacy controls to clear local history and review exports before sharing them.

## Purpose and access

**Single purpose** — Help users investigate and optionally interrupt supported pre-submit requests that match recently edited form data.

| Dashboard item | Proposed justification |
| --- | --- |
| activeTab | Start monitoring in the tab the user explicitly activates. |
| scripting | Run the bundled field monitor and page API instrumentation on authorized documents. Register persistent monitoring only for approved sites. |
| storage | Store settings, bounded sanitized activity and temporary readiness information locally. |
| Optional HTTP and HTTPS hosts | Request a specific site when the user opts into future monitoring. Websites are unknown at installation. |
| Optional webRequest | Correlate eligible request metadata for accessible pages with page reports. The listener does not request bodies or headers. |
| Remote code | The submitted package runs bundled code. No external script delivery or backend analysis. |

Review [permission details](permissions.md), [coverage](detection-limitations.md) and [privacy fields](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy) against the final ZIP. Confirm disclosures about website content, personal and financial data, authentication-related content, user activity and browsing information using the dashboard definitions. Sensitive content may be processed transiently on device. Excluding password inputs does not guarantee that request strings contain no secrets. Local reports can retain site origins, times, field categories and outcomes. The extension sends no activity to its developer. Users control local exports.

## Data-use review

Review each applicable dashboard definition, including processing on the device. The publisher must make the final declarations.

| Data to consider | What the extension does |
| --- | --- |
| Personal and financial information | Temporarily compares eligible email, telephone and card-like input with supported outgoing strings on the device. Stores categories and outcomes. |
| Authentication and website content | Password controls are excluded from value matching. Other request strings can contain sensitive material, including credentials or messages. They are processed in memory. No passkey access. |
| Web history and user activity | Records monitored page and destination origins, interaction and request metadata, timing and outcomes. Origins may identify people. No general browser history permission. |
| Transfers and use | No advertising, sale, analytics, credit scoring, remote processing or developer access to activity. Websites still make their own requests. Users can export and share reports themselves. |

## Reviewer walkthrough

1. No account, credentials or paid features are required. Open the popup, choose the offline playground and run an example. This demonstrates simulated evidence only.
2. For a live check, use a disposable profile. From the matching source checkout run `node test-sites/demo.mjs` with Node 22. Open `http://127.0.0.1:3000/` in Chrome. The loopback server is a separate test fixture. The extension itself requires no server.
3. Choose **Activate on this tab** and keep Monitor enabled. Paste only `demo@example.invalid`. Compare the numbered receipt with the dashboard's fetch attempt before submission.
4. Follow the [demo steps](../README.md#local-demo) to compare Strict cancellation and an explicit submission. Optional persistent access and browser observation are unnecessary for this demonstration.
5. Restore Monitor, pause monitoring, clear local history and stop the test server. Downloaded reports must be removed separately.

## Submission checklist

- Run [release checks](github-publishing.md) on the intended commit. Upload the inner versioned ZIP with the [manifest at its root](https://developer.chrome.com/docs/webstore/prepare).
- Verify the [128×128 icon](../extension/public/icons/icon-128.png) and [1280×800 synthetic dashboard capture](store/dashboard.png). Review [listing requirements](https://developer.chrome.com/docs/webstore/cws-dashboard-listing) and preview the listing. To refresh the capture, set `PSS_STORE_CAPTURE=1` for a local release check. Inspect it before committing.
- Confirm a public [privacy policy](privacy-policy.md) URL in a signed-out browser, publisher identity, support contact, category, languages and distribution regions. Verify the final data-use answers and certifications yourself. No credentials belong in this repository.
- Suggested reviewer steps — open Guide, try the offline sample, then use a controlled form with synthetic values. Activate before typing, inspect the timeline, and clear history. The playground simulates events and does not verify live interception. No account is needed.
- Follow the [publishing procedure](https://developer.chrome.com/docs/webstore/publish) only after owner approval. Confirm the uploaded version, review warnings and check the intended visibility before submitting.
