# Extension interface review

Version 1.4.1 includes the project credit in all three languages. The popup and dashboard share a footer, and the offline guide includes the same names. See the [release notes](release-1.4.1.md) and [verification results](test-results.md).

[Before activation](setup/activate.png) · [Monitoring](setup/monitor.png) · [Dashboard](setup/dashboard.png) · [Light theme](dashboard-light.png) · [Page alert](alert.png)

## What changed and why

The old popup showed six display tools across two rows. For a site with history, reading through mode details and the latest evidence could push the dashboard link below the visible area. The old dashboard put appearance settings beside investigation controls, and its API totals used three numbers separated by slashes.

The first research pass covered the visual system, popup constraints, contrast, motion, keyboard and navigation. Comparing the existing workflows against that plan left two gaps. A user needed a way to tell whether checks had stopped even when monitoring was active. They also needed labels for every number in the API breakdown. A second pass covered alert behavior and accessible tables. All ten decisions below have an implementation and a check.

| Review question | Decision and evidence |
| --- | --- |
| 1. Does this look like the website? | Bundle the exact Manrope file, font license, shield and wave from the [website](../site/). The release test compares the bytes and rejects substitutions. No font or artwork downloads at runtime. |
| 2. Is the next action clear? | [Chrome popup behavior](https://developer.chrome.com/docs/extensions/develop/ui/add-popup) and [size limits](https://developer.chrome.com/docs/extensions/reference/api/action) informed the layout. At 418 × 600 in English, after the guide closes, the disclosure, activation and decline controls fit together. Once activated, the dashboard becomes the mint action. |
| 3. Can someone tell what the counts mean? | The three counters use saved evidence for the current origin. The toolbar badge covers all sites. The status text separates monitoring from request coverage. [Example of reduced coverage](popup.png). A match alone cannot establish delivery. |
| 4. Is navigation predictable? | Appearance and learning tools sit in the header. The website scope and export action stay beside the title. Reports, the map, weekly summary and detail level form a separate row. The keyboard shortcut to skip to activity works with 1,000 test events. |
| 5. Can someone compare APIs? | The API breakdown follows destinations. Row and column headers follow the [W3C table tutorial](https://www.w3.org/WAI/tutorials/tables/two-headers/). Browser tests check the accessible names and open the table during narrow layout checks. |
| 6. Does the interface communicate without color? | Status words, labeled priorities and outcomes remain visible alongside colored markers. Review against [use of color](https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html) and [contrast minimum](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html). |
| 7. Is motion optional? | The shield moves once for 3.8 seconds. Request paths animate briefly. Both respect [reduced motion](https://www.w3.org/WAI/WCAG22/Understanding/animation-from-interactions.html). Browser checks verify the shield and path animations are off when requested. |
| 8. Can someone finish using the keyboard? | Test the skip button, disclosure, decline, pagination, playground and lesson dismissal. Keep modal interactions separate from the timeline. See [W3C modal guidance](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/). |
| 9. Can someone keep typing through an alert? | Preserve focus during nonblocking alerts and use the local dashboard to review evidence later. The [W3C alert pattern](https://www.w3.org/WAI/ARIA/apg/patterns/alert/) informed this choice. Blocking decisions continue to use the existing browser prompt. |
| 10. Does it adapt? | Check the dashboard at 320, 375, 768 and 1280 pixels. Test large text, Hindi, Gujarati, English and saved light mode. The popup grows to 430 pixels with larger text. Long explanations and translations can scroll vertically. |

## Iterations

The initial browser pass fell short on typography and contrast. The browser's body font overrode the document font. A previous dark button rule could show white text against a mint hover state. The export legend also had insufficient contrast. The next pass corrected these problems and reorganized the narrow dashboard toolbar. The final pass removed a brief opacity transition on dialogs, labeled the API columns and moved those details out of the way of the activity feed.

Automated accessibility checks covered 20 view and preference combinations across two runs, with no violations reported in the final scans. The tests used axe-core in a temporary local browser harness. It is not included in the extension. This is a 10/10 result against the project checklist. It does not measure user satisfaction or establish full WCAG conformance. A screen reader review and feedback from first-time users would provide additional evidence.

## Boundaries

The picture guide is a static dark document with a print layout. It has no preference-reading script. The popup, dashboard and page alert follow the saved theme. Browser-owned prompts keep their native appearance. The alert uses system fonts in its isolated shadow root to avoid exposing extension resources to websites. The extension requests the same permissions and uses the existing monitoring, retention and messaging paths.

## File guide

- `extension/src/popup/App.tsx` and `extension/src/reports.tsx` render the tab status, choice to activate, request health, counters and links.
- `extension/src/dashboard.tsx` groups navigation and exposes the API table. `extension/src/guide.tsx` handles the display toolbar and walkthrough.
- `extension/src/popup/theme.css` and `index.css` style both documents. `extension/src/popup/main.tsx` and the dashboard import the styles. `extension/popup.html` and `extension/dashboard.html` set the initial theme.
- `extension/src/preferences.ts` and `extension/src/content/privacy-alert.ts` share the dark default. `extension/public/setup/index.html` provides the static guide.
- `vite.config.ts` packages the website assets and font license. `scripts/release-files.mjs` checks the archive. Regression coverage lives in `tests/browser.mjs`, `tests/dashboard.mjs` and `tests/release.test.mjs`.
