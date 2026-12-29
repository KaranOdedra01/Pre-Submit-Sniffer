# Pre-Submit Sniffer 1.3.2

## Before updating

For an existing installation, save any report you need before updating. Reports can identify websites and remain on your device until you delete them. The update removes earlier activity, rules and origin-based settings from extension local storage. When legacy data is detected, monitoring pauses. Check Chrome site grants, remove unwanted grants and use **Settings and history → Resume all monitoring**. Reload open tabs and reselect any protection mode you need.

## Privacy and control

- An inline notice explains what is compared and saved before you activate a tab, grant automatic access or resume monitoring. You can close without activating.
- Recognized password and one-time-code fields are excluded from interaction logging and matching. The page monitor still inspects supported request strings, which may include sensitive information.
- Field activity and matched requests stay in the browser session. Unmatched request details are discarded unless you enable diagnostics for a site during that session. Saved counts reflect that choice.
- Retention defaults to 24 hours, enforced on access. Browser restart, extension reload, disable or update ends session history sooner. Site rules and modes reset. A paused site triggers a global pause on restart. Browser permissions persist independently.
- Exports start with daily totals. Detailed reports can reveal addresses and times. The optional Chrome metadata check is described separately from page inspection.
- The extension disables incognito operation and adds no permissions. The packaged guide covers practice, activation, monitoring and reviewing evidence in English, Hindi and Gujarati.

## Installation and verification

For a manual installation verify the SHA-256 companion, extract the versioned ZIP and load the folder containing `manifest.json`. For a manual update replace the files in the original folder and click **Reload** in `chrome://extensions`. Avoid running multiple copies together. Chrome manages updates to Store installations separately.

[Privacy policy](privacy-policy.md) · [Detection limits](detection-limitations.md) · [Test results in the source repository](https://github.com/KaranOdedra01/Pre-Submit-Sniffer/blob/main/docs/test-results.md)

A page can interfere with monitoring. A reported match or stop does not establish delivery. WebSocket checks are observation only. Review the limitations before using Strict on a live form.
