// Vendor references and scope are documented in docs/tracker-list.md.
// Match destinations only. Never look up a hostname over the network.
export const purposes = {
  Analytics: "This service can count visits and actions on a website.",
  Advertising: "This service can measure what people do after seeing an ad.",
  "Behavior analytics":
    "This service can help a website understand clicks and scrolling.",
} as const;

type Service = {
  name: string;
  category: keyof typeof purposes;
  hosts: readonly string[];
  subdomainsOf?: string;
};

const services: readonly Service[] = [
  {
    name: "Google Analytics",
    category: "Analytics",
    hosts: ["google-analytics.com"],
    subdomainsOf: "google-analytics.com",
  },
  {
    name: "Google Ads",
    category: "Advertising",
    hosts: [
      "www.googleadservices.com",
      "pagead2.googlesyndication.com",
      "ad.doubleclick.net",
    ],
    subdomainsOf: "g.doubleclick.net",
  },
  {
    name: "X Pixel",
    category: "Advertising",
    hosts: ["analytics.twitter.com", "static.ads-twitter.com"],
  },
  {
    name: "Microsoft Clarity",
    category: "Behavior analytics",
    hosts: [],
    subdomainsOf: "clarity.ms",
  },
  {
    name: "Mixpanel",
    category: "Analytics",
    hosts: [
      "api.mixpanel.com",
      "api-js.mixpanel.com",
      "api-eu.mixpanel.com",
      "api-in.mixpanel.com",
    ],
  },
  {
    name: "Amplitude",
    category: "Analytics",
    hosts: ["api2.amplitude.com", "api.eu.amplitude.com"],
  },
  {
    name: "Segment",
    category: "Analytics",
    hosts: ["api.segment.io", "eu1.api.segmentapis.com"],
  },
  {
    name: "PostHog",
    category: "Analytics",
    hosts: ["us.i.posthog.com", "eu.i.posthog.com"],
  },
];

export function identifyTracker(origin: string | null): Service | undefined {
  if (!origin) return;
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return;
  }
  if (
    !["https:", "http:", "ws:", "wss:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  )
    return;
  const host = url.hostname.replace(/\.$/, "");
  if (host.includes("..") || host.startsWith(".")) return;
  return services.find(
    (service) =>
      service.hosts.includes(host) ||
      (service.subdomainsOf !== undefined &&
        host.endsWith("." + service.subdomainsOf)),
  );
}
