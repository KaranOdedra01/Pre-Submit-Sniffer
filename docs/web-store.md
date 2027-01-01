# Chrome Web Store submission worksheet · 1.4.1

This worksheet is for Chrome only. The [Edge listing](https://microsoftedge.microsoft.com/addons/detail/presubmit-sniffer/agobegaphggjopgjplcmgoobbljkcblm) uses a [separate privacy policy](https://karanodedra01.github.io/Pre-Submit-Sniffer/edge-privacy.html).

Use the extension ZIP from `release:check`. Upload `Pre-Submit-Sniffer-1.4.1.zip` with `manifest.json` at its root. Keep the checksum beside the ZIP for verification. The generated source archive, outer CI archive, screenshots and checksum are separate from the extension upload.

The 1.4.1 interface opens in dark mode by default. Select the sun or moon to switch themes. The popup shows saved activity for the current site and the dashboard separates investigation tools from display preferences.

## English listing

**Pre-Submit Sniffer**

See when supported requests match recent form input before submission. Review evidence locally and optionally stop eligible calls.

### Detailed description

Before typing, choose a tab or grant access to a site for future visits. Pre-Submit Sniffer compares recent email, phone and card-like entries with supported outgoing requests for 15 seconds on your device. Request text can contain private messages or credentials. Recognized password and one-time-code fields are skipped.

The extension keeps field activity, matches, website and destination origins, times and outcomes in your browser session. It can record field activity even without a match. History expires on access after 24 hours by default and clears on browser restart or extension reload. You can pause, revoke access or clear history. The extension sends no activity to the developer.

Monitor lets requests continue. Warn asks about eligible calls unless a saved rule decides. Strict tries to stop eligible calls and can interrupt a website. WebSocket checks are observation only. Websites can interfere with monitoring. A match cannot prove delivery.

Open a request to inspect its destination and timing. Optional diagnostics keep unmatched request metadata for a site this session, even before typing. Optional Chrome observation compares request metadata for permitted sites. Exports default to daily totals. Detailed downloads can identify sites and survive clearing. Try the offline Playground with sample data first.

### Links and assets

- [Homepage](https://karanodedra01.github.io/Pre-Submit-Sniffer/) · [Privacy policy](https://github.com/KaranOdedra01/Pre-Submit-Sniffer/blob/main/docs/privacy-policy.md) · [Public support](https://github.com/KaranOdedra01/Pre-Submit-Sniffer/issues)
- Created and managed by Karan Odedra and Vishal Nakum.
- Karan Odedra · [Private support](mailto:karanodii9@gmail.com). Ask users to omit sensitive data.
- Upload [padded icon](store/icon-128.png) and [small tile](store/tile.png). Suggested screenshot order is [investigate a match](store/investigation.png), [follow destinations](store/flow.png), [dashboard](store/dashboard.png), [privacy controls](store/controls.png). These are synthetic local tests. The flow and dashboard captures include unmatched diagnostics. The investigation uses optional browser observation. The dashboard shows an optional seven-day maximum, bounded by the browser session.
- Run `node scripts/store-art.mjs` to render the tile and padded icon. Build first, then run `PSS_STORE_CAPTURE=1 node tests/browser.mjs` (PowerShell uses `$env:PSS_STORE_CAPTURE='1'`). Repeat with `node tests/browser-observation.mjs` under the same environment for the investigation and controls. Review the images and rerun `npm run release:check` after changing guide assets. See [image specifications](https://developer.chrome.com/docs/webstore/images).

## Single purpose and permissions

Help users investigate and optionally interrupt supported attempts to send recently edited form information before an observed submit. Reports, practice and tracker labels explain that activity.

| Permission | Purpose |
| --- | --- |
| activeTab | Temporary access to the chosen top-level tab after the user invokes the extension. |
| scripting | Inject bundled monitoring code into authorized documents and register scripts for specifically approved sites. |
| storage | Keep bounded evidence and site decisions in trusted session storage. Save display options, retention preference and a restart review flag locally. Remove older local evidence on upgrade. |
| Optional http://*/* and https://*/* | Websites are chosen after installation. The popup requests the displayed scheme and host pattern for future visits. Chrome patterns cannot restrict ports. Non-default ports use temporary activation. Each embedded frame needs site authorization. |
| Optional webRequest | Compare permitted Chrome request URLs reduced to origins, method and timing with page evidence. No blocking, header or request body access via this listener. Separate page wrappers inspect supported request strings. |

All executable code, examples and tracker labels are packaged. No remote executable code or remote analysis service. Incognito is disabled.

## Privacy practices to review before certification

Use the [dashboard definitions](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy) and [user data guidance](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq). Include local processing in the assessment.

| Category | Evidence |
| --- | --- |
| Personally identifiable information | Email and phone entries are compared in memory. |
| Financial and payment information | Card-like values are compared in memory. |
| Web history | Monitored page and destination origins, times and counts can identify visited sites. |
| User activity | Form interaction, script-read, submit and protection metadata, including activity without a match. |
| Website content | Form controls, supported request text, query data, structured and encoded strings. |
| Authentication information and personal communications | Recognized credential controls are skipped. Credentials and messages may still occur in request text or unmarked controls. Assess incidental processing under each current definition. |
| Health and location | No dedicated detector or geolocation permission. Origins and general request text can reveal sensitive context. Review before excluding either category. |

Confirm actual publisher practices for transfers, access, support, sale, ads, credit decisions and [Limited Use](https://developer.chrome.com/docs/webstore/program-policies/limited-use). No automated test can sign these declarations.

## Instructions for reviewers

1. No login, payment or server is needed to use the extension. In Playground choose **Add sample email** and **Simulate an early request**. This is a simulation. Compare Monitor and Strict.
2. For an optional real request, run `node test-sites/demo.mjs` from the matching source revision with Node 22.18. Open `http://127.0.0.1:3000/`, read the notice and activate the tab in Monitor. Leave automatic sending enabled. Enter only `demo@example.invalid`. Compare the port 3001 receipt with the dashboard fetch entry.
3. Clear the input, select Strict and repeat. Look for a reported stop and unchanged `/receipts` count. Switch back to Monitor, disable automatic sending and submit separately. The submit uses port 3000. Stop the fixture with Ctrl+C.
4. Review **Settings and history**, turn unmatched diagnostics on and off and clear history. On a permitted default-port site, review the exact grant, pause and remove always-on access. Optional browser observation may need a restart or lack permission for a destination. Disable it in the dashboard. Delete any test exports separately.

## Publisher checklist

- [ ] Publish the matching policy and reviewer resources. Check the homepage, policy and support links signed out. Confirm the version is higher than any upload for the intended item.
- [ ] Verify registration, publisher identity, contact, two-step verification, any trader requirements and the extension ID. Avoid running unpacked and Store copies together. Their storage and permissions can differ.
- [ ] Complete the [listing](https://developer.chrome.com/docs/webstore/cws-dashboard-listing), category, privacy answers, certifications, test instructions, visibility, regions, payment and publication controls in the developer account.
- [ ] Preview the screenshots, inspect upload warnings and confirm distribution before [submitting](https://developer.chrome.com/docs/webstore/publish). Verify the real Store installation after approval.
