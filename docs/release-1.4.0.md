# Pre-Submit Sniffer 1.4.0

## Before updating

Save any reports you need. Updating or reloading ends session history and resets site modes, rules and diagnostics. Chrome site permissions persist independently. Review those grants and reselect the protection mode you want before continuing.

## What changed

- See the current site, monitoring status and request coverage together. The popup shows saved requests, matches and reported stops above the dashboard link.
- Follow a reported match from the page to its destination. Compare risk groups and open **Checks by API** for a labeled table of saved requests, matches and unverified outcomes.
- Switch between dark and light mode with the sun or moon. Existing light-mode choices are preserved. Use **Aa** for larger text. The new layout supports English, Hindi, Gujarati and reduced motion.
- The guide, playground, alerts and reports share the updated design. The extension bundles its own font and artwork. No new permissions are required.

## Install or upgrade

1. Download **Pre-Submit-Sniffer-1.4.0.zip** and **Pre-Submit-Sniffer-1.4.0.zip.sha256** from the release assets. GitHub’s automatic source downloads require a build.
2. Compare the SHA-256 digest with the companion file and extract the ZIP. The folder should contain **manifest.json** at its root.
3. For a new installation, open `chrome://extensions`, enable **Developer mode** and choose **Load unpacked**. For an existing installation, replace the files in the original folder and choose **Reload**. Refresh open sites.

## Scope

A page can interfere with monitoring. A reported match or stop cannot confirm what reached a server. WebSocket checks remain observation only. History expires on access after 24 hours by default or earlier when the session ends. Unmatched request details require optional diagnostics.

[Installation guide](https://github.com/KaranOdedra01/Pre-Submit-Sniffer/blob/v1.4.0/docs/setup.md) · [Privacy policy](https://github.com/KaranOdedra01/Pre-Submit-Sniffer/blob/main/docs/privacy-policy.md) · [Test results](https://github.com/KaranOdedra01/Pre-Submit-Sniffer/blob/v1.4.0/docs/test-results.md)
