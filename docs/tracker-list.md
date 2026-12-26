# Known tracker addresses

Pre-Submit Sniffer uses a small local list of addresses associated with analytics or advertising services. A label describes the service's usual purpose. It cannot verify what code ran, who received data, whether tracking took place or whether an attempt succeeded.

| Service | Address rules | Vendor reference |
| --- | --- | --- |
| Google Analytics | google-analytics.com and its subdomains | [Google tag settings](https://developers.google.com/tag-platform/security/guides/csp) |
| Google Ads | www.googleadservices.com, pagead2.googlesyndication.com, ad.doubleclick.net and subdomains of g.doubleclick.net | [Google Ads and conversion tags](https://developers.google.com/tag-platform/security/guides/csp) |
| X Pixel | analytics.twitter.com and static.ads-twitter.com | [Conversion tracking](https://help.x.com/en/business-and-advertising/conversion-tracking-for-websites) |
| Microsoft Clarity | Subdomains of clarity.ms | [Clarity domains](https://learn.microsoft.com/en-us/clarity/setup-and-installation/clarity-csp) and [how session recordings work](https://learn.microsoft.com/clarity/faq/) |
| Mixpanel | api.mixpanel.com, api-js.mixpanel.com, api-eu.mixpanel.com and api-in.mixpanel.com | [Regional ingestion servers](https://docs.mixpanel.com/changelogs) |
| Amplitude | api2.amplitude.com and api.eu.amplitude.com | [HTTP V2 API](https://www.amplitude.com/docs/apis/analytics/http-v2) |
| Segment | api.segment.io and eu1.api.segmentapis.com | [HTTP tracking API](https://www.twilio.com/docs/segment/connections/sources/catalog/libraries/server/http-api) |
| PostHog | us.i.posthog.com and eu.i.posthog.com | [Ingestion domains](https://posthog.com/docs/advanced/content-security-policy) |

## Scope and maintenance

Only the destination hostname is compared. Subdomain rules require a dot boundary. Ports and protocol differences do not change a service label. Custom domains, proxies, unsupported requests, ordinary script loads and tracking behind a site's own server may be invisible. A missing label does not establish safety. A listed hostname can also support other features.

To update the list, verify each host against vendor documentation, update extension/src/shared/trackers.ts and this table together, then run tests/trackers.test.ts and the browser suite. Rules ship with extension releases. Existing records use the current list when displayed.
