# Pre-Submit Sniffer 1.3.1

This patch improves destination accuracy, fetch compatibility and local history reporting. It adds no permissions or remote services.

## Request checks

- The URL parser now receives the original target, preserving nonbreaking spaces that can change the destination.
- Known invalid methods and detectable GET or HEAD bodies are left to native fetch validation. They no longer trigger a misleading protection prompt.
- A locked or previously consumed Request body is distinguished from an unread stream. The monitor does not consume either body.

## History

Missed actions count reports that could not be recorded. Removed for space counts records displaced by storage limits. Older combined losses preserve earlier network totals whose causes cannot be separated. Clearing all history resets all three. Validation reuses repeated origin checks only within one read.

## Installation and upgrade

Verify Pre-Submit-Sniffer-1.3.1.zip against its SHA-256 companion and extract it. For a standalone GitHub bundle, use the extension subfolder. For an existing unpacked installation, replace the compiled files in the same folder, click Reload at chrome://extensions and refresh open tabs. Confirm version 1.3.1. No history reset is required.

Page reports cannot prove server delivery. Read the [coverage limits](detection-limitations.md) and [privacy policy](privacy-policy.md).
