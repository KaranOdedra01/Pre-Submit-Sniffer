# Pre-Submit Sniffer 0.26.0

A local Chrome MV3 extension for investigating form interactions and outgoing page API attempts. See when an outgoing body matched recent input before an observed submit. Page reports can be incomplete or manipulated. Delivery remains unverified.

[Security and performance review](docs/review-0.16.md) covers the checks performed, measured storage reads and remaining limits.

## Share on GitHub

Run `npm run package:github` to build a standalone upload folder. See the [publishing guide](docs/github-publishing.md) for step-by-step instructions. The generated folder contains the installable extension and a separate README for users.

## Investigating a request in 0.26.0

Expand a request in Activity to see the source and destination origins, linked field edits in local time, and the recorded request report. The evidence section explains field attribution, inspection limits, browser evidence and submit timing. Review priority still describes which reports deserve attention first.

Choose **Browser metadata** to see saved reports with matching Chrome request metadata, even after you turn observation off. **Advanced** shows how the correlation worked. The marker cannot verify a field value or server delivery. A missing marker leaves the outcome unknown.

## Exploring large histories in 0.25.0

On the dashboard, press Tab and Enter to skip to **Live activity**. Choose an activity type, then combine **Request API**, **Request outcome** and a destination to narrow the list. Selecting **All**, **Form actions** or **Script reads** clears request refinements. **Reset filters** keeps the selected website.

Use the page selector or previous and next buttons to move through 25 events at a time. Destinations and site rules show 12 entries per page. The displayed range follows new activity, so rows can shift while browsing. Site summaries cover the selected website. **Save report** includes the entire filtered timeline across pages, subject to retention and the date range. Review the report before sharing.

## Monitoring busy pages

The monitor reserves reporting capacity for matches with recent field edits. Each document can have 20 reports in flight and forward 120 reports in a ten-second window. Ordinary reports stop at 16 in flight or 108 forwarded, leaving room for matches. Heavy traffic can still cause gaps. The popup can show **Cannot check all requests** and return to ready after a successful report following ten seconds without another omission. Saved history cannot reconstruct skipped requests.

The monitor also releases observers and event listeners for removed open shadow roots, shares simultaneous browser readiness checks for one document, and reduces the cost of trimming full histories. No additional permissions are required.

## Investigating matches

Expand a request in **Live activity** to see how the body was checked, why inspection was incomplete, and whether Chrome saw compatible metadata. A whole value match can come from a string inside a JSON object or array submitted as a form value. A match still depends on a recent eligible edit. The extension skips binary contents and streams, and reports malformed JSON or oversized supported inputs as unverified.

The number matcher rejects negative amounts and simple decimal lookalikes. It still accepts common grouped phone numbers. A pasted URL or a sentence containing an equals sign can resemble a form, so form decoding uses a conservative key format. See the [inspection limits](docs/detection-limitations.md) for examples and tradeoffs.

After granting site access, check the popup for page readiness. A paused or newly authorized site can still need activation or a reload.

The dashboard's **Browser observation** section shows whether permission is off, the listener is unavailable, the worker is waiting for eligible requests, or it has received metadata from a monitored frame. Choose **Recheck status** to check the current worker and retry listener registration with existing permission. This sends no test traffic and requests no permissions.

The worker status covers all monitored sites and resets on a worker restart. The two saved counts follow the website filter. They show how many page matches have browser annotations and how many saved attempts were uninspected. These counts include older reports, including activity from before the permission was enabled.

In the dashboard, choose **Enable browser observation** to request optional Chrome request metadata. The switch grants no site access. Chrome needs access to both the initiating and destination sites. A full browser restart may be needed after enabling it. Expand an activity to see whether Chrome observed compatible metadata for a reported match. Missing evidence is inconclusive. The field match still comes from the page and server delivery remains unknown.

Choose **Disable browser observation** to remove the permission. Previous annotations follow the same retention and deletion rules as their activity.

Open the dashboard and expand **Checks by API** for saved attempts, match counts and unverified outcomes. Each request counts once, even when it matches several categories. Expand a matching activity to see which recent edits support the report. Multiple plausible edits in one category are marked ambiguous. Advanced view shows synthetic field identifiers for linked edits.

Temporary site access covers only the top frame. An embedded page needs persistent access for its own origin. Reports use the embedded page's origin, so look under that site or select all websites. Visibility starts after activation and may require a reload after permissions change.

## Privacy controls in 0.19.0

The worker restricts local storage to trusted extension contexts. Monitored documents receive scoped settings. If saved monitoring preferences conflict with history or history cannot be recovered safely, monitoring pauses. Check your site permissions, paused sites and protection rules before you resume. Some damaged records may be lost.

Matching reports require a recent browser-generated edit of the same category in that document. The page can still interfere with instrumentation. A reported stop is a page claim and does not establish what reached a server.

## Download a privacy report

Choose a website and any activity filters, then select **Save report**. Choose dates in local time or select **Today**. The preview counts saved activity only. Gaps in the chart mean there are no saved records for those days. A listed address alone cannot prove tracking or delivery.

- For a PDF, select **Print / Save PDF** and choose **Save as PDF** in Chrome. Review the preview and turn off browser headers and footers to omit the extension URL.
- For a data file, select **Download JSON**. The default is a summary. Select **Include individual events in JSON** to add sanitized event metadata. Addresses and times can reveal browsing activity. Review before sharing.
- For a smaller disclosure, select **Daily totals only**. The preview, JSON and printable report omit addresses, tracker names, exact times and individual events. Dates, counts and the selected activity filter can still reveal information. Disable browser print headers and footers separately.

[Sample PDF from synthetic activity](docs/sample-report.pdf) | [Report preview](docs/export.png)

## Install and try

[Open the step-by-step setup guide with screenshots](docs/setup.md). In the popup or dashboard choose **Guide → Setup in pictures** for offline instructions.

1. Open chrome://extensions in Chrome, enable Developer mode and choose **Load unpacked**. Select the built **dist** folder or the extracted release folder containing manifest.json.
2. On a normal HTTP or HTTPS page, click the toolbar action and **Activate on this tab**. Wait for **Checking requests**. Reload the site and activate again if you update the extension. Persistent access is optional on eligible origins.
3. Start in **Monitor**. **Warn** offers a browser confirmation on supported matching fetch calls. **Strict** cancels those calls. Either can disrupt sites. The dashboard lets you override the mode for matching fetch calls to a selected origin. Overrides are inactive in Monitor.
4. Click **Open dashboard**. The report starts with the current website when available. Choose **All websites** to see other sites. Click **Matches** or an address to narrow the list. Expand a row to see details. **Save report** opens a preview of the filtered activity. Clearing history applies to the selected website or all websites, regardless of the list filter.

### Known tracker identification

Open **Dashboard > Live activity > Known trackers**. Choose a website to narrow the list. Each service shows all saved attempts to listed addresses and how many matched form data before an observed submit. Open a request to see the destination and an explanation of what the service usually does.

Labels also appear in reports, on the flow map, beside ranked weekly destinations and on matching alerts. The [offline address list](docs/tracker-list.md) covers eight services. A label alone cannot prove tracking or delivery. Unlisted addresses may still track activity.

![Known tracker filter with synthetic test records](docs/trackers.png)

### Choose your language

At the top of the popup or dashboard, select **English**, **हिन्दी** or **ગુજરાતી**. English is the default. The choice applies to both windows, the guide and practice form, reports, alerts and Warn prompts. Chrome controls its own permission dialogs and confirmation buttons. Technical values, addresses and JSON export keys stay unchanged. Browser error details may appear in English.

![Hindi popup](docs/popup-hi.png)

![Gujarati dashboard](docs/dashboard-gu.png)

### Weekly privacy summary

Open the dashboard and select **Weekly summary**. Choose a total to chart request attempts, before-submit matches, reported stops or script reads by day. The website menu scopes the whole summary. The two lists show up to five websites with the most matches and five destinations with the most attempts. Timeline filters apply only to the activity list and its report preview and exports.

History defaults to 24 hours. Choose **Keep 7 days** to retain future activity for up to a week across all monitored sites. You can shorten this under **Your history**. The view covers today and the previous six local dates. Days without records may reflect missing coverage or deleted history. Changing the setting cannot restore old records.

![Weekly privacy summary for synthetic activity](docs/weekly.png)

### Script activity detection

Select **Script reads** under **Live activity**. Open a row to see the website, field type and time. The popup and website report also count reads. A script may read a field to check spelling or format. A read by itself cannot tell you whether anything was sent. Check **Matches** separately for outgoing attempts.

The extension watches the first ordinary JavaScript value read for up to 15 seconds after a supported email, phone or possible card edit. It skips passwords and fields with custom value properties. Some reads can be missed. The page can imitate activity and the exact script file is unknown.

![Reported reads on a synthetic form](docs/script-reads.png)

### After updating or reloading the extension

Refresh any website tabs that were open before the update. Activate monitoring again if needed and check for **Checking requests**. An old tab can lose its connection to Chrome's extension runtime. The old monitor stops when it detects this. Activity during that gap may be missing.

### Privacy risk indicators

On the dashboard, choose a group to filter live activity. Open a request to see why it received its label. The popup shows the latest match for the current website. The site report counts each request once and the map shows labels inside each destination.

- **Review first** means a match before an observed submit involved a possible card number or a different address. A change in protocol or port also counts as a different address. The same company may control both addresses.
- **Review** means an email or phone match at the same address before an observed submit.
- **Limited checks** takes priority when evidence is incomplete or unreliable. A match can still appear here.
- **No match seen** means no early match was found in the data checked. Some requests may be missed.

These are review suggestions. They cannot establish safety, ownership, intent or delivery. Allowed calls and reported stops keep their own outcome labels. Form actions alone receive no risk label.

![Privacy indicator filters with synthetic activity](docs/risk.png)

### Visual data flow map

Open the dashboard and choose **Data flow map**. Use the website menu to see one source or all websites. Each arrow points to the intended destination of saved attempts. A reported stop still appears because the site tried to make the request. Delivery and later server forwarding are unknown.

The map starts with matches before an observed form submit. Select **All attempts** to include other requests, even ones the extension could not check. Open a destination for the times, methods, data types and reported outcomes. The map follows the website menu independently of timeline filters. It is excluded from printed reports.

![Map of synthetic request attempts](docs/data-flow.png)

### Website privacy reports

Choose **Website privacy report** in the popup for the current site. In the dashboard, choose **Website reports** and select **All websites** to compare saved activity. Select **View report** to see the matching data types, addresses and outcomes for one site. Choose **View activity** to investigate individual requests.

Counts cover saved records across tabs for that exact address, including protocol and port. A different address can belong to the same company. A request may match even when its outcome is uncertain. **Print / Save PDF** opens Chrome's print dialog for the selected report. Check addresses and activity times before sharing.

![Website privacy report with synthetic activity](docs/site-report.png)

### Real-time privacy alerts

A small message appears in the lower right of a monitored page when a supported request matches a recent entry before an observed submit. It shows the category and destination address. Select **View details** for the source, time and request method. **Dismiss** hides the message. It does not cancel the request. New matches update the same alert while it is open.

![Example of an on-page alert](docs/alert.png)

Alerts are on by default. Turn off **Show privacy alerts** in the popup under **Settings and history** or on the dashboard. This affects all monitored sites and leaves history, the badge and protection settings unchanged. These messages appear inside the monitored page and cannot confirm delivery. Check the extension dashboard for saved evidence if you miss an alert.

### Try it without a server

Choose **Learn** in the popup or dashboard. Select **Reveal the clue** and pick what the evidence supports. Practice reading a field, a request before submit, a known tracker address and a reported stop. Each answer comes with an explanation. Retry questions as needed. Your final score counts first tries and lists topics to review. **Practice again** starts over. Closing clears progress.

![Interactive privacy lesson](docs/learning.png)

Click **Guide** for a three-step tour. Choose **Try a sample** to start offline. Open **Playground** in the popup or dashboard to practice offline.

1. Pick an example, then click **Add sample email**. No typing is needed.
2. Run the example. Compare a script read, an early email request, a tracker visit, an email sent toward a tracker, a request after Submit and a request with unreadable contents.
3. Switch between **Monitor**, **Warn** and **Strict** to see how the same example changes. In Warn, use **Allow once** or **Cancel** for a matching early request. Strict simulates cancellation for the two supported early matches.
4. **Try again** clears the example and keeps the practice mode. Closing resets everything in the playground.

These are fixed simulations using the local tracker list. The examples never contact the addresses shown. They do not test a live site or verify browser protection. Use the local demo below for an actual test request.

- Use the moon or sun to change the theme. **Aa** toggles larger text. Chrome remembers these choices locally.
- **Simple** explains what happened. **Advanced** adds technical information to the timeline. Expand a request to see the method, format, source and limits.
- The toolbar number counts matches across all sites in retained history, including reported stops. It updates when the worker starts or history changes. It can lag while idle. No number means no saved matches at the last check.
- The arrow represents the intended destination. Reported cancellations show a stop symbol. Motion is disabled when the system requests reduced motion.

![Guided start](docs/guide.png)
![Practice example](docs/playground.png)
![Advanced report with dark mode and larger text](docs/dark.png)

### Local network test

With Node 22 installed, run `npm run demo` from the source folder. Visit http://127.0.0.1:3000 and activate monitoring. Paste only **demo@example.invalid**. The page automatically attempts a POST to port 3001 before submission. Check the dashboard. Switch to Strict, clear the field and paste again. Uncheck automatic sending to compare with **Submit**. Stop the demo with Ctrl+C. Both servers listen only on loopback and discard POST bodies. The count at /receipts resets on restart.

### Reading the report

The top card shows the latest match for the chosen website. **From** is the page you visited. **Tried to send to** is the target address. A match is a page report, so the extension cannot confirm delivery. If you see only form actions, the extension saw you use a form but has no matching request to show.


![Popup with example monitoring data](docs/popup.png)
![Investigation dashboard with synthetic data](docs/dashboard.png)

## Reproduce the build

Use Node 22 and the committed npm lockfile. The browser suite downloads a test browser during setup and uses an isolated disposable profile with Developer mode enabled.

```sh
npm ci
npm run lint
npm run typecheck
npm test
npm run build
npx playwright install chromium --no-shell
npm run test:browser
```

Use `npm run dev` for watch builds. Reload the unpacked extension after changes.

## Permissions and scope

**activeTab** enables temporary user-initiated access. **scripting** injects the two local monitors. **storage** holds bounded local metadata, settings and session authorization. Optional HTTP and HTTPS host patterns enable explicit per-site access. Optional **webRequest** lets the worker compare request metadata for fetch, XHR and sendBeacon. No default host grants, analytics, backend, remote code or declarativeNetRequest.

[Coverage](docs/detection-limitations.md) · [Test results](docs/test-results.md) · [Architecture](docs/architecture.md) · [Permissions](docs/permissions.md) · [Privacy](docs/privacy-policy.md) · [Threat model](docs/threat-model.md)
