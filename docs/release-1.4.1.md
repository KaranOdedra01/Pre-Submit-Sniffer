# Pre-Submit Sniffer 1.4.1

Created and managed by Karan Odedra and Vishal Nakum.

## Before updating

Save any reports you need. Updating or reloading ends session history and resets site modes, rules and diagnostics. Browser site permissions persist independently. Review those grants and reselect the protection mode you want before continuing.

## What changed

- The downloadable extension now credits Karan Odedra and Vishal Nakum at the bottom of the popup, dashboard and offline setup guide in English, Hindi and Gujarati.
- The installation guide, README and website gallery show the current release.
- Automated browser checks cover the credits across all three languages. Permissions, detection, site access and data retention are unchanged from 1.4.0.

## Install or upgrade

**Edge** — Open [Pre-Submit Sniffer on Microsoft Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/presubmit-sniffer/agobegaphggjopgjplcmgoobbljkcblm) in desktop Edge. Check that the publisher is **Karan Odedra**, select **Get**, review the prompt and choose **Add extension**. Edge manages updates. No ZIP or Developer mode is needed. [Edge privacy policy](https://karanodedra01.github.io/Pre-Submit-Sniffer/edge-privacy.html).

**Chrome**

1. Download **Pre-Submit-Sniffer-1.4.1.zip** and **Pre-Submit-Sniffer-1.4.1.zip.sha256** from the release assets. GitHub’s automatic source downloads require a build.
2. Compare the SHA-256 digest with the companion file and extract the ZIP. The folder should contain **manifest.json** at its root.
3. For a new installation, open `chrome://extensions`, enable **Developer mode** and choose **Load unpacked**. For an existing installation, replace the files in the original folder and choose **Reload**. Refresh open sites.

## Scope

A page can interfere with monitoring. A reported match or stop cannot confirm what reached a server. WebSocket checks remain observation only. History expires on access after 24 hours by default or earlier when the session ends. Unmatched request details require optional diagnostics.

[Installation guide](https://github.com/KaranOdedra01/Pre-Submit-Sniffer/blob/v1.4.1/docs/setup.md) · [Privacy policy](https://github.com/KaranOdedra01/Pre-Submit-Sniffer/blob/main/docs/privacy-policy.md) · [Test results](https://github.com/KaranOdedra01/Pre-Submit-Sniffer/blob/v1.4.1/docs/test-results.md)
