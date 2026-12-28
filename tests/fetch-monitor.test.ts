// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { installFetchMonitor } from "../extension/src/instrumentation/fetch-monitor";
import { installXhrMonitor } from "../extension/src/instrumentation/xhr-monitor";
import { installBeaconMonitor } from "../extension/src/instrumentation/beacon-monitor";
import { captureNativeApis } from "../extension/src/instrumentation/payload-classifier";
import type { ContentNetworkAttempt } from "../extension/src/shared/types";

describe("installFetchMonitor", () => {
  const cleanups: (() => void)[] = [];

  afterEach(() => {
    while (cleanups.length > 0) {
      cleanups.pop()?.();
    }
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function setup(onAttempt: (attempt: ContentNetworkAttempt, body: unknown) => boolean) {
    const nativeFetch = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response("ok", { status: 200 })),
    );
    const globalMock = {
      ...globalThis,
      fetch: nativeFetch,
    } as typeof globalThis;
    let seq = 0;
    const handle = installFetchMonitor({
      globalRef: globalMock,
      natives: captureNativeApis(globalThis),
      getBaseOrigin: () => "https://shop.example",
      isEnabled: () => true,
      nextEventId: () => "page_attempt",
      nextSequence: () => ++seq,
      now: () => 1000,
      onAttempt,
    });
    cleanups.push(handle.uninstall);
    return { globalMock, nativeFetch };
  }

  it("uses native URL whitespace rules and skips invalid fetch calls", async () => {
    const attempts: ContentNetworkAttempt[] = [];
    const { globalMock, nativeFetch } = setup(a => { attempts.push(a); return false; });
    for (const method of ["GET", "HEAD", "", " POST ", "TRACE"]) {
      await globalMock.fetch("/test", { method, body: "sample" });
    }
    await globalMock.fetch(new Request("https://shop.example/", {
      method: "POST", body: "sample",
    }), { method: "GET" });
    expect(nativeFetch).toHaveBeenCalledTimes(6);
    expect(attempts).toHaveLength(0);
    for (const url of ["/path", " https://other.example", "\u00a0https://other.example", "?q=test"]) {
      await globalMock.fetch(url);
      expect(attempts.at(-1)?.destinationOrigin).toBe(new URL(url, "https://shop.example").origin);
    }
  });

  it("reports locked, released and consumed requests without changing their state", async () => {
    const statuses: string[] = [];
    const { globalMock } = setup(a => { statuses.push(a.inspectionStatus); return false; });
    const req = new Request("https://shop.example/", { method: "POST", body: "sample" });
    if (!req.body) throw new Error("Expected a request body");
    const reader = req.body.getReader();
    await globalMock.fetch(req);
    expect(req.bodyUsed).toBe(false);
    expect(req.body.locked).toBe(true);
    reader.releaseLock();
    await globalMock.fetch(req);
    expect(await req.text()).toBe("sample");
    await globalMock.fetch(req);
    expect(statuses).toEqual(["uninspected_locked", "uninspected_stream", "uninspected_locked"]);
  });

  it("handles non-object init values without skipping attempt telemetry", async () => {
    const attempts: ContentNetworkAttempt[] = [];
    const { globalMock, nativeFetch } = setup((attempt) => {
      attempts.push(attempt);
      return false;
    });

    await globalMock.fetch("https://api.example/ping", 123 as unknown as RequestInit);

    expect(nativeFetch).toHaveBeenCalledTimes(1);
    expect(attempts).toHaveLength(1);
    expect(attempts[0]).toMatchObject({
      requestApi: "fetch",
      method: "GET",
      destinationOrigin: "https://api.example",
      payloadType: "none",
      inspectionStatus: "inspected_metadata",
    });
  });

  it("inspects inherited data properties on init without treating them as opaque", async () => {
    const attempts: ContentNetworkAttempt[] = [];
    const bodies: unknown[] = [];
    const { globalMock } = setup((attempt, body) => {
      attempts.push(attempt);
      bodies.push(body);
      return false;
    });

    const inheritedInit = Object.create({
      method: "POST",
      body: "demo@example.invalid",
    }) as RequestInit;

    await globalMock.fetch("https://api.example/collect", inheritedInit);

    expect(attempts).toHaveLength(1);
    expect(attempts[0]).toMatchObject({
      method: "POST",
      payloadType: "text",
      bodyByteLength: 20,
      inspectionStatus: "inspected_metadata",
    });
    expect(bodies[0]).toBe("demo@example.invalid");
  });

  it("does not invoke getter accessors on init and marks them uninspected_opaque", async () => {
    const attempts: ContentNetworkAttempt[] = [];
    const { globalMock } = setup((attempt) => {
      attempts.push(attempt);
      return false;
    });

    let getterCalls = 0;
    const initWithGetter: RequestInit = {
      method: "POST",
      get body() {
        getterCalls += 1;
        return "demo@example.invalid";
      },
    };

    await globalMock.fetch("https://api.example/collect", initWithGetter);

    expect(getterCalls).toBe(0);
    expect(attempts[0]).toMatchObject({
      method: "OTHER",
      payloadType: "unsupported",
      inspectionStatus: "uninspected_opaque",
    });
  });

  it("cancels fetch with an AbortError DOMException even if DOMException is replaced later", async () => {
    const { globalMock, nativeFetch } = setup(() => true);
    vi.stubGlobal("DOMException", function BrokenDOMException() {
      throw new Error("page replaced DOMException");
    });

    await expect(
      globalMock.fetch("https://api.example/collect", {
        method: "POST",
        body: "demo@example.invalid",
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(nativeFetch).not.toHaveBeenCalled();
  });

  it("cancels XHR send with AbortError and cancels sendBeacon by returning false", () => {
    const nativeOpen = vi.fn();
    const nativeSend = vi.fn();
    class MockXhr {
      open(...args: unknown[]) {
        nativeOpen(...args);
      }
      send(...args: unknown[]) {
        nativeSend(...args);
      }
    }
    const nativeBeacon = vi.fn(() => true);
    class MockNavigator {
      sendBeacon = nativeBeacon;
    }
    const navInstance = new MockNavigator();
    const globalMock = {
      ...globalThis,
      XMLHttpRequest: MockXhr as unknown as typeof XMLHttpRequest,
      Navigator: MockNavigator as unknown as typeof Navigator,
      navigator: navInstance as unknown as Navigator,
    } as typeof globalThis;

    let seq = 0;
    const xhrHandle = installXhrMonitor({
      globalRef: globalMock,
      natives: captureNativeApis(globalThis),
      getBaseOrigin: () => "https://shop.example",
      isEnabled: () => true,
      nextEventId: () => "page_attempt",
      nextSequence: () => ++seq,
      now: () => 1000,
      onAttempt: () => true,
    });
    cleanups.push(xhrHandle.uninstall);

    const beaconHandle = installBeaconMonitor({
      globalRef: globalMock,
      natives: captureNativeApis(globalThis),
      getBaseOrigin: () => "https://shop.example",
      isEnabled: () => true,
      nextEventId: () => "page_attempt",
      nextSequence: () => ++seq,
      now: () => 1000,
      onAttempt: () => true,
    });
    cleanups.push(beaconHandle.uninstall);

    const xhr = new globalMock.XMLHttpRequest();
    xhr.open("POST", "https://api.example/collect?email=demo%40example.invalid");
    expect(() => {
      xhr.send("demo@example.invalid");
    }).toThrow(/Cancelled by Pre-Submit Sniffer/);
    expect(nativeSend).not.toHaveBeenCalled();

    const beaconResult = globalMock.navigator.sendBeacon(
      "https://api.example/beacon",
      "demo@example.invalid",
    );
    expect(beaconResult).toBe(false);
    expect(nativeBeacon).not.toHaveBeenCalled();
  });
});
