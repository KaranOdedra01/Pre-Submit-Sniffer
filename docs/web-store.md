# Chrome Web Store submission draft

This is a review worksheet. No publication or approval is implied.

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

## Submission checklist

- Run [release checks](github-publishing.md) on the intended commit. Upload the inner versioned ZIP with the [manifest at its root](https://developer.chrome.com/docs/webstore/prepare).
- Verify the [128×128 icon](../extension/public/icons/icon-128.png) and [1280×800 synthetic dashboard capture](store/dashboard.png). Review [listing requirements](https://developer.chrome.com/docs/webstore/cws-dashboard-listing) and preview the listing. To refresh the capture, set `PSS_STORE_CAPTURE=1` for a local release check. Inspect it before committing.
- Confirm a public [privacy policy](privacy-policy.md) URL in a signed-out browser, publisher identity, support contact, category, languages and distribution regions. Verify the final data-use answers and certifications yourself. No credentials belong in this repository.
- Suggested reviewer steps — open Guide, try the offline sample, then use a controlled form with synthetic values. Activate before typing, inspect the timeline, and clear history. The playground simulates events and does not verify live interception. No account is needed.
- Follow the [publishing procedure](https://developer.chrome.com/docs/webstore/publish) only after owner approval. Confirm the uploaded version, review warnings and check the intended visibility before submitting.
