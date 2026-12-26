import { it, expect } from "vitest";
import { identifyTracker } from "../extension/src/shared/trackers";

it.each([
  ["https://WWW.Google-Analytics.com.:8443", "Google Analytics"],
  ["https://google-analytics.com", "Google Analytics"],
  ["https://googleads.g.doubleclick.net", "Google Ads"],
  ["https://ad.doubleclick.net", "Google Ads"],
  ["https://www.googleadservices.com", "Google Ads"],
  ["https://pagead2.googlesyndication.com", "Google Ads"],
  ["https://analytics.twitter.com", "X Pixel"],
  ["https://static.ads-twitter.com", "X Pixel"],
  ["https://d.clarity.ms", "Microsoft Clarity"],
  ["https://api.mixpanel.com", "Mixpanel"],
  ["https://api-in.mixpanel.com", "Mixpanel"],
  ["https://api-js.mixpanel.com", "Mixpanel"],
  ["https://api-eu.mixpanel.com", "Mixpanel"],
  ["https://api.eu.amplitude.com", "Amplitude"],
  ["https://api2.amplitude.com", "Amplitude"],
  ["https://api.segment.io", "Segment"],
  ["https://eu1.api.segmentapis.com", "Segment"],
  ["https://eu.i.posthog.com", "PostHog"],
  ["https://us.i.posthog.com", "PostHog"],
])("recognizes %s", (url, name) => {
  expect(identifyTracker(url)?.name).toBe(name);
});

it.each([
  null,
  "",
  "invalid",
  "https://google-analytics.com.invalid",
  "https://notgoogle-analytics.com",
  "https://foo.api.segment.io",
  "https://mixpanel.com",
  "https://www.google.com",
  "https://checkout.example",
  "https://twitter.com",
  "https://api.segment.io@other.invalid",
  "https://other.invalid@api.segment.io",
  "https://other.invalid/?q=api.segment.io",
  "https://api.segment.io/path",
  "ftp://api.segment.io",
  "https://a..clarity.ms",
  "https://127.0.0.1:3000",
])("leaves unrelated or invalid destination %s unlabeled", (value) => {
  expect(identifyTracker(value)).toBeUndefined();
});
