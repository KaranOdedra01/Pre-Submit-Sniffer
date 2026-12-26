# Pre-Submit Sniffer 0.16.0 security and performance review

This is a local code review and synthetic regression test of the extension. It does not certify protection on third-party websites.

## Findings and changes

| Area | Finding | Change and verification |
| --- | --- | --- |
| Evidence | A record could describe an unreadable body and a field match at the same time. | The shared validator rejects that combination. New tests cover incoming attempts and stored records, including an unverified control. Existing contradictory records can be dropped during history recovery. |
| Site preferences | Loading preferences also read unrelated values, including saved activity. | On browsers with [storage.getKeys](https://developer.chrome.com/docs/extensions/reference/api/storage), the content script requests the current origin's policy, its destination rules and four display preferences. Tests cover a lookalike origin and a fallback without key listing. |
| Rule controls | Each storage change triggered a read for each mounted rule. A late initial response could overwrite a new selection. | Watch the specific key, apply changes directly and discard superseded initialization results. The dashboard updates its policy list only on relevant changes. |
| History | Multiple worker requests could complete out of order. | Each view serializes requests and schedules one refresh for changes received during a read. The periodic retention check remains. |

## Reproducible measurements

Run npm test and inspect tests/storage-reads.test.ts. A simulated burst of 100 notifications while the initial history response was pending resulted in two history requests total. The second response supplied the final state. Changing a display setting added zero history requests. The rule test used one initial read and no further reads during 100 unrelated updates. These are call counts in controlled tests. They do not measure CPU, memory or battery savings.

## Boundaries and residual risks

- The manifest declares activeTab, scripting and storage. HTTP and HTTPS host permissions remain optional. No external message listeners were found. The worker checks the extension UI sender for history and retention, and checks the tab and document for content reports.
- The isolated bridge validates page reports. Page scripts can still supply misleading, internally consistent evidence or interfere with instrumentation. A reported cancellation covers a supported call only. Backend forwarding remains invisible.
- Site preferences still require enumerating local key names. Older browsers without key listing use a full read and filter in memory. The content script also receives local change notifications. This optimization does not restrict the storage permissions of an extension context.
- Downloads can contain origins and timestamps. The JSON event option adds sanitized metadata. Review files before sharing. Clearing extension history does not delete downloaded files.
- Both npm audit --omit=dev --audit-level=moderate and npm audit --audit-level=high reported zero known vulnerabilities at review time. This checks registry advisories only.

See [test results](test-results.md), [permissions](permissions.md) and [coverage limits](detection-limitations.md).
