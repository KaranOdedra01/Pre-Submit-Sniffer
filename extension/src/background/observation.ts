import { isNormalizedPageOrigin, toNetworkDestinationOrigin } from "../security/redaction";
import type { NetworkEvent } from "../shared/types";

type Scope = Pick<NetworkEvent, "tabId" | "frameId" | "pageOrigin" | "timestamp"> & {
  documentId: string;
  destinationOrigin: string;
  method: string;
  resource: "xmlhttprequest" | "ping";
};

// Chrome supplies document attribution even though older @types omit it here.
type RequestDetails = Pick<chrome.webRequest.WebRequestDetails,
  "url" | "method" | "initiator" | "type" | "tabId" | "frameId"> &
  { documentId?: string; documentLifecycle?: string };

export function reduceRequest(d: RequestDetails): Scope | undefined {
  if (d.tabId < 0 || d.frameId < 0 || !d.documentId || d.documentLifecycle !== "active" ||
      !d.initiator || !isNormalizedPageOrigin(d.initiator) ||
      (d.type !== "xmlhttprequest" && d.type !== "ping") ||
      !["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"].includes(d.method)) return;
  const destinationOrigin = toNetworkDestinationOrigin(d.url);
  if (!destinationOrigin || !isNormalizedPageOrigin(destinationOrigin)) return;
  return {
    tabId: d.tabId, frameId: d.frameId, documentId: d.documentId, pageOrigin: d.initiator,
    destinationOrigin, method: d.method, resource: d.type, timestamp: Date.now(),
  };
}

interface Group {
  browser?: Scope;
  page?: { eventId: string; timestamp: number; eligible: boolean; retained: Promise<boolean> | undefined };
  ambiguous: boolean;
  timer: ReturnType<typeof setTimeout>;
}

// One quiet interval for both arrival orders. Competing calls, including
// non-matches, disqualify the whole group. Never choose the nearest by time.
export class RequestCorrelation {
  private groups = new Map<string, Group>();
  private suspendedUntil = 0;
  private checks = new Map<string, Promise<boolean>>();
  private pending = 0;
  private generation = 0;

  constructor(private readonly annotate: (eventId: string, scope: Scope) => void) {}

  clear() {
    this.generation++;
    for (const group of this.groups.values()) clearTimeout(group.timer);
    this.groups.clear();
    this.checks.clear();
  }

  private overload() {
    this.clear();
    this.suspendedUntil = Date.now() + 1500;
  }

  // Share only an outstanding readiness lookup for the same document. The
  // worker independently rechecks readiness and permission before annotation.
  async browser(scope: Scope, ready: () => Promise<boolean>): Promise<boolean> {
    if (Date.now() < this.suspendedUntil) return false;
    if (this.pending >= 128) {
      this.overload();
      return false;
    }
    const generation = this.generation;
    const key = JSON.stringify([scope.tabId, scope.frameId, scope.documentId, scope.pageOrigin]);
    let check = this.checks.get(key);
    if (!check) {
      check = ready();
      this.checks.set(key, check);
      const release = () => {
        if (this.checks.get(key) === check) this.checks.delete(key);
      };
      // Discard the lookup on settlement, leaving no reusable authorization cache.
      void check.then(release, release);
    }
    this.pending++;
    try {
      if (!await check || generation !== this.generation) return false;
      this.add(scope);
      return true;
    } finally {
      this.pending--;
    }
  }

  page(event: NetworkEvent, documentId: string, timestamp: number, retained?: Promise<boolean>) {
    if (!event.destinationOrigin || event.requestApi === "websocket") return;
    const eligible = Boolean(
      event.evidence &&
      event.evidence.category !== "none" &&
      (event.evidence.action === "observed" || event.evidence.action === "allowed") &&
      event.method !== "OTHER" &&
      event.method !== "SEND" &&
      event.method !== "OPTIONS" &&
      isNormalizedPageOrigin(event.destinationOrigin) &&
      !event.coverageFlags?.includes("wrapper_tampered"),
    );
    this.add({ tabId: event.tabId, frameId: event.frameId, documentId,
      pageOrigin: event.pageOrigin, destinationOrigin: event.destinationOrigin,
      method: event.method, resource: event.requestApi === "sendBeacon" ? "ping" : "xmlhttprequest",
      timestamp }, event.eventId, eligible, retained);
  }

  add(scope: Scope, eventId?: string, eligible = true, retained?: Promise<boolean>) {
    const now = Date.now();
    if (now < this.suspendedUntil || Math.abs(now - scope.timestamp) > 750) return;
    const { tabId, frameId, documentId, pageOrigin, destinationOrigin, method, resource } = scope;
    const key = JSON.stringify([tabId, frameId, documentId, pageOrigin, destinationOrigin, method, resource]);
    const previous = this.groups.get(key);
    if (previous) clearTimeout(previous.timer);
    else if (this.groups.size >= 128) {
      this.overload();
      return;
    }
    const group: Group = { ambiguous: false, ...previous, timer: setTimeout(() => {
      this.groups.delete(key);
      const { page, browser } = group;
      if (group.ambiguous || !page?.eligible || !browser ||
          Math.abs(page.timestamp - browser.timestamp) > 750) return;
      // Compare receipt times independently of write latency. Permission
      // changes and overload also invalidate pairs waiting for a slow write.
      if (!page.retained) {
        this.annotate(page.eventId, browser);
        return;
      }
      const generation = this.generation;
      void page.retained.then(saved => {
        if (saved && generation === this.generation) this.annotate(page.eventId, browser);
      }, () => undefined);
    }, 750) };
    if (eventId !== undefined) {
      if (group.page) group.ambiguous = true;
      group.page = { eventId, timestamp: scope.timestamp, eligible, retained };
    } else {
      if (group.browser) group.ambiguous = true;
      group.browser = scope;
    }
    this.groups.set(key, group);
  }
}
