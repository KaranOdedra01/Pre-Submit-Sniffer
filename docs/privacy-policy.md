# Privacy and data controls

## How Pre-Submit Sniffer uses your information

Pre-Submit Sniffer helps you investigate requests made while you fill out forms. When you activate a tab or grant access for future visits, the extension compares recent eligible email, phone and payment-card-like input with supported requests on your device. It does not read password field values or access passkeys. Outgoing strings may still contain private messages, credentials or other sensitive content. The matcher processes these in memory.

The extension stores settings and limited evidence locally, including site and destination origins, interaction times, field categories and request outcomes. Origins can reveal which services you use or identify you. The default history window is 24 hours, with pruning on access. Pause monitoring and use the dashboard to clear activity. Site permissions, preferences and files you exported are separate.

The developer receives no form values, browsing activity or reports through the extension. We do not sell this information or use it for advertising, credit decisions or unrelated purposes. Websites can still send their own requests. If you share a report, you decide who receives it. Review it first.

For privacy questions use [project support](https://github.com/KaranOdedra01/Pre-Submit-Sniffer/issues). Issues are public. Never include actual field values, credentials, visited addresses or exported history.

## Processing and local storage details

For each matching category the extension can save where a match was reported and whether comparison used Base64 decoding. Detailed JSON exports include these labels and the payload type. They omit edit identifiers, field names, parameter keys, raw queries, encoded strings and decoded values. Daily totals omit the per-event details.

History includes aggregate counts across all sites. Missed actions count reports the extension could not record. Removed for space counts records displaced by storage limits. Older combined losses preserve previous request totals whose causes cannot be separated. Expiration and manual deletion do not add to these counts. Clearing all history resets the totals. Clearing a single site preserves them.

During bursts, the worker briefly groups sanitized request reports from the same page origin before saving. This does not change what is stored, how long history is retained or which sites are monitored. History clearing still applies to older reports that are waiting to be saved.

If Chrome cannot confirm the local storage restriction, the worker declines new monitoring requests, stops browser observation and asks previously active documents to stop. This does not delete existing history. The worker checks storage access again when it starts again.

To prevent queued edits from restoring cleared history, the extension keeps a deletion time in browser session storage. Clearing one site associates that time with its origin. Clearing all history replaces those site entries with one global time. These markers disappear when the browser session ends and are excluded from reports. A warning temporarily retains edit references while you decide. No extra copy of a form value is saved.

Navigation recovery uses existing session readiness records. Rechecks carry a fixed command and are addressed to previous documents. No new history fields, site permissions or diagnostic logs are added. Readiness retries never replay a website request.

Release verification runs outside the installed extension in disposable test profiles using synthetic inputs. CI archives the build ZIP and its checksum. Personal profiles, activity databases and exported reports are excluded from the package.

The first-run guide and manual status check request no new host access. The popup displays the address pattern for optional persistent access. Troubleshooting uses existing runtime responses and keeps no separate diagnostic log. Unknown errors and unexpected health replies are replaced with fixed messages.

The rule editor displays the normalized destination origin before saving. Paths, queries and credentials from the address are excluded from the rule key. Rules are site preferences and remain after clearing history. Resetting site rules leaves the site mode and existing activity history unchanged. The decision filter adds no stored data.

Website comparisons run locally using existing reports and do not extend retention. Standard JSON includes comparison boundaries in Unix milliseconds and counts for each destination origin, even when individual events are disabled. These details can reveal activity patterns. Choose **Daily totals only** to omit the comparison, exact times, service names and addresses from the preview and download.

The investigation timeline uses existing local metadata. It saves no extra copies of field edits or confidence explanations. Turning off browser observation stops new observations. Previously saved metadata markers remain visible until those records expire or you clear them.

Dashboard filters and page positions are temporary. A report covers every page of the filtered activity in its date range. The filter description can include the request API and reported outcome, including in daily totals. Review the export scope before sharing. The updated controls do not require additional permissions or collect new evidence.

During bursts, the worker can share an in-progress document readiness check. It discards the lookup when it settles and checks authorization again before adding browser evidence. Removed open shadow roots release their observers and event listeners. No new traffic log, raw value cache or persistent diagnostics are added.

The page matcher can parse a JSON object or array inside a supported form value. Parsed strings and intermediate objects stay within the in-memory comparison. Activity explanations use existing metadata. No form keys, JSON keys or extracted values are added to reports.

The observation diagnostic stores one yes/no flag in the current worker's memory. It records whether the listener received eligible metadata from any monitored frame. It resets when the listener is replaced, permission is removed or the worker restarts. The dashboard calculates coverage counts from existing local records. No extra history is stored and checking status sends no network probe.

Browser observation is off by default. With permission, Chrome can send the worker request URLs for accessible sites. The worker immediately reduces eligible URLs to origins and checks the monitored document. It does not request bodies or headers from Chrome. Short-lived comparisons stay in worker memory. A matching activity and its detailed JSON export can include a marker that Chrome saw compatible metadata. Disabling the permission stops new annotations. Clearing activity removes its marker.

Pre-Submit Sniffer runs locally. It sends no analytics, browsing history, form values, bodies or reports to an external service. Websites continue to make their own requests. Monitor does not prevent them.

The field monitor records synthetic IDs, types, interaction times and frame metadata. The page matcher temporarily handles up to 16 supported inputs, eligible for 15 seconds. A periodic sweep discards expired candidates. Background timer throttling can delay cleanup. Password input values are excluded. Supported outgoing strings can contain sensitive information and are processed transiently. Full field values, request bodies, headers, paths, queries and credentials are excluded from event records.

Chrome local storage is restricted to trusted extension contexts. Monitored documents receive only applicable settings. A separate local record keeps global enablement and paused site origins alongside the history snapshot. These preferences survive clearing history. If the records disagree or history cannot be recovered, monitoring pauses and the popup asks you to review settings. A local recovery flag clears when you resume. Damaged records may be removed.

Local records include origins including ports, timestamps, tab and frame numbers, API, method, payload class, optional size, match category, timing, action and coverage flags. Hostnames and activity times can identify a site or user. Treat exported JSON as private. Review it before sharing. No browser history API is used.

History is capped at 500 field and 500 network entries with a combined store budget. Expiration defaults to 24 hours. Choose 1, 6 or 24 hours or opt into 7 days in the dashboard. The setting applies to all monitored websites. The weekly summary uses the same retained records. No separate summary is stored. Shortening retention removes older records and increasing it cannot restore them. Pruning runs on access, so inactive profiles can retain expired entries until the next operation. Clear site or all history through the popup or dashboard. Pause first to avoid new events. Pause, permissions, site modes and overrides survive history deletion. Reset overrides to Follow site mode, switch sites to Monitor, and revoke persistent access separately. Exported files remain under your control.

Display choices for theme, text size, report view and guide visibility are stored as local switches. Clearing history keeps them. The toolbar shows a count across websites, visible to anyone who can see the browser. It shows no field value, category or site name. The built-in practice form uses a fixed example and writes no activity records.

On-page alerts show the field category and destination address to anyone looking at your screen. More details include the source origin, time and request method. Alerts never display typed values or full request URLs. The global mute setting is stored locally. Alerts create no additional history or external traffic.

Website reports are calculated locally from retained activity. Printed copies and PDFs can include website addresses, times, data categories and outcomes. Clearing extension history does not remove copies you have saved or printed.

Script reads use the same local field history. A read report contains the field category, synthetic identifier, source origin, time and interaction metadata. No value, script URL or call stack is added. Individual read reports are optional in JSON.

The interface language is a local setting and survives clearing activity history. Translation works offline. In Warn mode the page can observe the language code used for its confirmation prompt. No translation service receives activity or form data.

Known tracker names are looked up in a list packaged with the extension. No hostname or event is sent out for classification. The lookup adds no stored records.

## Downloaded reports

Multi-category matches can link locally to synthetic edit event identifiers. These identifiers do not encode form values. Chrome document IDs are used for session readiness and excluded from local event history. Individual JSON records can include all reported categories, but exclude document IDs, field IDs and edit event IDs.

Daily totals only is optional. It excludes website and destination addresses, tracker names, individual records, the time zone and exact generation time from the report. The date range, activity filter, counts and days remain. Browser print headers and footers may add extra details. The regular report keeps addresses and can identify a user through a hostname.

PDF and JSON summaries can include website and destination addresses, dates, time zone, report time, tracker names and activity counts. Optional JSON events include times, origins, categories and request or interaction metadata. Reports exclude typed values, request bodies and internal identifiers. Review the file before sharing. Clearing extension history does not delete downloaded copies.

## Practice lessons

Learn uses fixed examples. Addresses are displayed as text only. Lessons neither read your activity nor create activity records. Answers and scores stay in memory until you close or restart the lessons.

The built-in playground displays a fixed sample address and simulated requests. It accepts no personal values and never contacts the displayed destinations. Its mode choices and results do not change real protection settings or history. Closing the playground discards them.

When storage key listing is available, the extension lists local key names to find site rules without loading saved activity during preference initialization. Key names can contain origins. Older browsers may return the whole local store for filtering. Local change notifications can include event history. Filtering reduces unnecessary reads but does not isolate extension contexts.

The illustrated setup instructions and screenshots are bundled locally. Opening the guide does not send activity or contact GitHub. The example screenshots show a test profile and simulated activity.
