# Pre-Submit Sniffer privacy policy

For the Microsoft Edge Add-ons edition, read the [Edge privacy policy](https://karanodedra01.github.io/Pre-Submit-Sniffer/edge-privacy.html). This page covers Chrome.

Version 1.4.1 · 30 December 2026 · Published by Karan Odedra

Created and managed by Karan Odedra and Vishal Nakum.

Pre-Submit Sniffer checks whether supported requests on sites you choose contain recent form entries. It works on your device. The extension sends no activity, form values or reports to the publisher, analytics providers or other external services.

The extension bundles its own interface artwork and font. Changing the theme or text size does not send information to the publisher.

**Limited Use.** Pre-Submit Sniffer’s use and transfer of information received from Chrome and Google APIs complies with the Chrome Web Store User Data Policy, including the [Limited Use requirements](https://developer.chrome.com/docs/webstore/program-policies/limited-use). We use the information only for the monitoring, protection and reporting features described here. We do not sell it, use it for advertising or credit decisions, transfer it for unrelated purposes, or give people access to your activity through the extension.

## Privacy and data controls

Open the extension on an ordinary web page and activate the tab before typing. You may instead approve the displayed site pattern for future visits. Chrome keeps that permission until revoked. Embedded documents need their own site authorization. Chrome host patterns can cover multiple ports. The popup offers temporary activation on non-default ports. Incognito is disabled. The offline Playground uses examples and needs no site access.

## Information handled on your device

| Information | How it is used and kept |
| --- | --- |
| Form entries and request content | On authorized pages the monitor compares recent email, telephone and card-like entries with supported request strings, including query parameters, bodies and WebSocket messages. The comparison window is 15 seconds. It can process messages, credentials, financial, health or other private information present in those strings. It does not save raw field values or request bodies in history. Recognized password and one-time-code fields are skipped. Unmarked or custom controls may escape recognition. |
| Field activity | Interaction types, field categories, edits, supported script reads, submission signals, timestamps and tab, frame or event identifiers help explain what happened. They can be recorded even without a matching request. |
| Request evidence | For matches, the extension keeps page and destination origins (scheme, host and port), timing, method, API, inspection and match categories, size and decision metadata when available. Origins and times can identify browsing activity. The toolbar can show a match count. |
| Optional troubleshooting | Unmatched requests are checked but their individual reports are discarded by default. Turning on **Include unmatched requests** under **Settings and history** saves their metadata for that site in this session, even before an edit. Turn it off to stop saving new ones. Clear site history to remove previous records. |
| Optional browser observation | If you enable this dashboard option, Chrome can supply request URLs and metadata for permitted sites. The extension compares origins, method, timing and document context with page reports. This API check requests no bodies or headers. It can add a corroboration marker. The separate page monitor still inspects supported request text. |
| Preferences | Display, language, guide and alert preferences, the retention limit and a flag indicating whether monitoring needs review can persist locally. Site modes, rules, diagnostics choices, individual pauses and readiness records use Chrome session storage. Chrome manages permissions separately. |

## Retention and deletion

- Detailed history uses trusted extension session storage. It clears on browser restart, extension reload, disable or update. Closing one tab may leave history in the current session. Worker suspension alone does not clear it. See [Chrome storage behavior](https://developer.chrome.com/docs/extensions/reference/api/storage#property-session).
- Records expire when accessed after the chosen limit of 1, 6 or 24 hours or 7 days. The default is 24 hours. Up to 500 field and 500 network events fit within a shared size budget. Older events can disappear earlier. Weekly views can only summarize retained data.
- Pause monitoring for a site or globally under **Settings and history**. A site pause becomes a global pause at restart. Review remaining grants before resuming. Remove always-on access there or through Chrome. Disable optional browser observation separately in the dashboard. Pausing and revoking do not erase history.
- Use **Clear site history** or **Clear all history** to delete saved activity. Uninstalling removes extension storage. Updating an older installation to 1.4.1 removes legacy local history and site settings and pauses monitoring for review when legacy data is found. Removing storage entries cannot erase separate backups.
- **Save report** defaults to daily totals. If you choose details, JSON or printed reports may reveal addresses, times and activity. You control saving and sharing. Delete files separately, including any synced or backup copies.

Websites still handle their own requests. A match, cancellation report or missing alert cannot establish what a server received. The extension cannot prevent all disclosures.

## Support

Email [Karan Odedra](mailto:karanodii9@gmail.com) at karanodii9@gmail.com for private questions. Support email is separate from extension activity. The recipient can read what you choose to send. Use synthetic examples and omit passwords, payment details, browsing history and exported reports. GitHub issues are public.
