import type {
  ContentNetworkAttempt,
  NetworkCoverageFlag,
  NetworkHttpMethod,
} from "../shared/types.js";
import {
  classifyRequestPayload,
  extractSafeDestinationOrigin,
  normalizeHttpMethod,
  type CapturedNativeApis,
} from "./payload-classifier.js";

const XHR_WRAPPER_SYMBOL = Symbol.for("pss.xhrWrapper.v1");

interface TrackedXhrMetadata {
  readonly method: NetworkHttpMethod;
  readonly destinationOrigin: string | null;
  readonly destinationUnverified: boolean;
  readonly opaqueScheme: boolean;
  readonly query?: string;
}

export interface XhrMonitorOptions {
  readonly globalRef: typeof globalThis;
  readonly natives: CapturedNativeApis;
  readonly getBaseOrigin: () => string | null;
  readonly isEnabled: () => boolean;
  readonly nextEventId: () => string;
  readonly nextSequence: () => number;
  readonly now: () => number;
  readonly onAttempt: (
    attempt: ContentNetworkAttempt,
    body: unknown,
    query?: string,
  ) => boolean;
}

export interface XhrMonitorHandle {
  readonly wrappedOpen: unknown;
  readonly wrappedSend: unknown;
  readonly xhrPrototype: object | undefined;
  readonly uninstall: () => void;
}

/**
 * Instruments XMLHttpRequest.prototype.open and XMLHttpRequest.prototype.send
 * using WeakMap per-instance state so reused XHR instances, `this` binding,
 * callbacks, event ordering, and native exceptions remain completely intact.
 */
export function installXhrMonitor(
  options: XhrMonitorOptions,
): XhrMonitorHandle {
  const XhrCtor = options.globalRef.XMLHttpRequest;
  const xhrProto =
    typeof XhrCtor === "function"
      ? (XhrCtor.prototype as XMLHttpRequest | undefined)
      : undefined;

  if (
    !xhrProto ||
    typeof xhrProto.open !== "function" ||
    typeof xhrProto.send !== "function"
  ) {
    return {
      wrappedOpen: undefined,
      wrappedSend: undefined,
      xhrPrototype: undefined,
      uninstall: () => undefined,
    };
  }

  // eslint-disable-next-line @typescript-eslint/unbound-method -- Reflect.apply restores the caller's receiver
  const originalOpen = xhrProto.open;
  // eslint-disable-next-line @typescript-eslint/unbound-method -- Reflect.apply restores the caller's receiver
  const originalSend = xhrProto.send;

  const flaggedOpen = originalOpen as unknown as {
    [XHR_WRAPPER_SYMBOL]?: boolean;
  };
  if (flaggedOpen[XHR_WRAPPER_SYMBOL] === true) {
    return {
      wrappedOpen: originalOpen,
      wrappedSend: originalSend,
      xhrPrototype: xhrProto,
      uninstall: () => undefined,
    };
  }

  let active = true;
  const rawDomException = (
    options.globalRef as { readonly DOMException?: unknown }
  ).DOMException;
  const NativeDOMException =
    typeof rawDomException === "function"
      ? (rawDomException as typeof DOMException)
      : undefined;
  const trackedRequests = new WeakMap<object, TrackedXhrMetadata>();

  const wrappedOpen = function (
    this: XMLHttpRequest,
    ...args: unknown[]
  ): unknown {
    // OPENED can synchronously run a handler that calls send() or open().
    // Publish provisionally, rolling back only our own failed transition.
    const previous = trackedRequests.get(this);
    let pending: TrackedXhrMetadata | undefined;
    if (active && options.isEnabled()) {
      try {
        const method = normalizeHttpMethod(args[0], "GET");
        const dest = extractSafeDestinationOrigin(
          args[1],
          options.getBaseOrigin(),
          options.natives,
          { allowRequest: false },
        );
        pending = {
          method,
          destinationOrigin: dest.destinationOrigin,
          destinationUnverified: dest.destinationUnverified,
          opaqueScheme: dest.opaqueScheme,
          ...(dest.query !== undefined ? { query: dest.query } : {}),
        };
        trackedRequests.set(this, pending);
      } catch {
        // Fail open: open() must still run natively.
      }
    }

    try {
      return Reflect.apply(originalOpen, this, args);
    } catch (error) {
      if (pending && trackedRequests.get(this) === pending) {
        if (previous) trackedRequests.set(this, previous);
        else trackedRequests.delete(this);
      }
      throw error;
    }
  };

  const wrappedSend = function (
    this: XMLHttpRequest,
    ...args: unknown[]
  ): unknown {
    let cancelled = false;
    if (active && options.isEnabled()) {
      try {
        const meta = trackedRequests.get(this);
        if (meta !== undefined) {
          const body = meta.method === "GET" || meta.method === "HEAD" ? undefined : args[0];
          const payload = classifyRequestPayload(body, options.natives);
          const flags: NetworkCoverageFlag[] = [];
          if (meta.destinationUnverified) {
            flags.push("destination_unverified");
          }

          const attempt: ContentNetworkAttempt = {
            eventId: options.nextEventId(),
            requestApi: "xhr",
            method: meta.method,
            destinationOrigin: meta.destinationOrigin,
            payloadType: payload.payloadType,
            bodyByteLength: payload.bodyByteLength,
            inspectionStatus:
              meta.opaqueScheme &&
              payload.inspectionStatus === "inspected_metadata"
                ? "uninspected_opaque"
                : payload.inspectionStatus,
            ...(flags.length > 0 ? { coverageFlags: flags } : {}),
            timestamp: options.now(),
            sequence: options.nextSequence(),
          };
          cancelled = options.onAttempt(attempt, body, meta.query);
        }
      } catch {
        // Fail open: send() must still run natively.
      }
    }

    if (cancelled) {
      const abortError = NativeDOMException
        ? new NativeDOMException("Cancelled by Pre-Submit Sniffer", "AbortError")
        : Object.assign(new Error("Cancelled by Pre-Submit Sniffer"), {
            name: "AbortError",
          });
      throw abortError;
    }

    return Reflect.apply(originalSend, this, args);
  };

  (wrappedOpen as unknown as { [XHR_WRAPPER_SYMBOL]?: boolean })[
    XHR_WRAPPER_SYMBOL
  ] = true;
  (wrappedSend as unknown as { [XHR_WRAPPER_SYMBOL]?: boolean })[
    XHR_WRAPPER_SYMBOL
  ] = true;

  function uninstall() {
    active = false;
    // A page may lock just one method. Restore only wrappers we still own.
    try {
      if (xhrProto?.open === wrappedOpen) xhrProto.open = originalOpen;
    } catch { /* A frozen wrapper stays passive. */ }
    try {
      if (xhrProto?.send === wrappedSend) xhrProto.send = originalSend;
    } catch { /* A frozen wrapper stays passive. */ }
  }
  try {
    xhrProto.open = wrappedOpen;
    xhrProto.send = wrappedSend;
    if (xhrProto.open !== wrappedOpen || xhrProto.send !== wrappedSend) throw new Error();
  } catch {
    uninstall();
    return {
      wrappedOpen: undefined,
      wrappedSend: undefined,
      xhrPrototype: xhrProto,
      uninstall: () => undefined,
    };
  }

  return {
    wrappedOpen,
    wrappedSend,
    xhrPrototype: xhrProto,
    uninstall,
  };
}
