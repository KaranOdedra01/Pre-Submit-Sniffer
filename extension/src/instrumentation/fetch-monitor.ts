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
  type PayloadClassificationResult,
} from "./payload-classifier.js";

const FETCH_WRAPPER_SYMBOL = Symbol.for("pss.fetchWrapper.v1");
const nativeGetOwnPropertyDescriptor = Object.getOwnPropertyDescriptor.bind(Object);
const nativeGetPrototypeOf = Object.getPrototypeOf.bind(Object);

function readStaticInitProperty(
  initObj: object,
  prop: string,
): { readonly opaque: boolean; readonly value: unknown } {
  let cursor: object | null = initObj;
  let depth = 0;
  while (cursor !== null && depth < 16) {
    const desc = nativeGetOwnPropertyDescriptor(cursor, prop);
    if (desc !== undefined) {
      if ("value" in desc) {
        return { opaque: false, value: desc.value };
      }
      return { opaque: true, value: undefined };
    }
    cursor = nativeGetPrototypeOf(cursor) as object | null;
    depth += 1;
  }
  return { opaque: prop in initObj, value: undefined };
}

export interface FetchMonitorOptions {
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

export interface FetchMonitorHandle {
  readonly wrappedFetch: typeof fetch | undefined;
  readonly uninstall: () => void;
}

function extractRequestBodyMetadata(
  input: unknown,
  init: unknown,
  natives: CapturedNativeApis,
): PayloadClassificationResult {
  try {
    if (init !== null && typeof init === "object") {
      const initBody = (init as { body?: unknown }).body;
      if (initBody !== undefined && initBody !== null) {
        return classifyRequestPayload(initBody, natives);
      }
    }
  } catch {
    return {
      payloadType: "unsupported",
      bodyByteLength: null,
      inspectionStatus: "uninspected_error",
    };
  }

  try {
    if (
      natives.RequestCtor !== undefined &&
      input !== null &&
      typeof input === "object" &&
      input instanceof natives.RequestCtor &&
      natives.requestBodyGetter !== undefined
    ) {
      const stream = natives.requestBodyGetter.call(input);
      if (stream === null) {
        return {
          payloadType: "none",
          bodyByteLength: 0,
          inspectionStatus: "inspected_metadata",
        };
      }
      let locked = natives.streamLockedGetter?.call(stream) ?? false;
      if (natives.requestBodyUsedGetter !== undefined) {
        locked ||= natives.requestBodyUsedGetter.call(input);
      }
      return {
        payloadType: "readable_stream",
        bodyByteLength: null,
        inspectionStatus: locked ? "uninspected_locked" : "uninspected_stream",
      };
    }
  } catch {
    return {
      payloadType: "unsupported",
      bodyByteLength: null,
      inspectionStatus: "uninspected_error",
    };
  }

  return {
    payloadType: "none",
    bodyByteLength: 0,
    inspectionStatus: "inspected_metadata",
  };
}

function extractFetchMethod(
  input: unknown,
  init: unknown,
  natives: CapturedNativeApis,
): NetworkHttpMethod {
  try {
    if (init !== null && typeof init === "object") {
      const initMethod = (init as { method?: unknown }).method;
      if (initMethod !== undefined) {
        return normalizeHttpMethod(initMethod, "GET");
      }
    }
  } catch {
    return "OTHER";
  }

  try {
    if (
      natives.RequestCtor !== undefined &&
      input !== null &&
      typeof input === "object" &&
      input instanceof natives.RequestCtor &&
      natives.requestMethodGetter !== undefined
    ) {
      return normalizeHttpMethod(
        natives.requestMethodGetter.call(input),
        "GET",
      );
    }
  } catch {
    return "OTHER";
  }

  return "GET";
}

/**
 * Installs non-blocking window.fetch metadata instrumentation while preserving
 * native Promise behavior, arguments, errors, and unconsumed ReadableStreams.
 */
export function installFetchMonitor(
  options: FetchMonitorOptions,
): FetchMonitorHandle {
  const originalFetch = options.globalRef.fetch;
  if (typeof originalFetch !== "function") {
    return {
      wrappedFetch: undefined,
      uninstall: () => undefined,
    };
  }

  const flaggedOriginal = originalFetch as typeof fetch & {
    [FETCH_WRAPPER_SYMBOL]?: boolean;
  };
  if (flaggedOriginal[FETCH_WRAPPER_SYMBOL] === true) {
    return {
      wrappedFetch: originalFetch,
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

  const wrappedFetch = function (
    this: unknown,
    ...args: Parameters<typeof fetch>
  ): ReturnType<typeof fetch> {
    if (active && options.isEnabled()) {
      try {
        const input = args[0] as unknown;
        const init = args[1] as unknown;
        const initObj =
          init !== null && typeof init === "object" ? init : undefined;
        // Avoid invoking caller-supplied getters or Proxy traps on init.
        const bodyInfo = initObj
          ? readStaticInitProperty(initObj, "body")
          : { opaque: false, value: undefined };
        const methodInfo = initObj
          ? readStaticInitProperty(initObj, "method")
          : { opaque: false, value: undefined };
        const body: unknown = bodyInfo.value;
        const opaque = bodyInfo.opaque || methodInfo.opaque;
        const snapshot = { body, method: methodInfo.value };

        const dest = extractSafeDestinationOrigin(
          input,
          options.getBaseOrigin(),
          options.natives,
          { allowRequest: true },
        );
        const method = opaque
          ? "OTHER"
          : extractFetchMethod(input, snapshot, options.natives);
        // Preserve native validation and rejection instead of prompting for
        // calls that cannot be dispatched. Never clone or read a Request.
        const rawMethod = methodInfo.value;
        const invalidMethod = typeof rawMethod === "string" &&
          (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(rawMethod) ||
            /^(CONNECT|TRACE|TRACK)$/i.test(rawMethod));
        const payload = opaque
          ? ({
              payloadType: "unsupported",
              inspectionStatus: "uninspected_opaque",
              bodyByteLength: null,
            } as const)
          : extractRequestBodyMetadata(input, snapshot, options.natives);

        const forbidsBody = method === "GET" || method === "HEAD";
        const invalid = invalidMethod || (forbidsBody && !opaque &&
          (body != null || payload.payloadType === "readable_stream"));
        if (!invalid) {
          const flags: NetworkCoverageFlag[] = [];
          if (dest.destinationUnverified) {
            flags.push("destination_unverified");
          }

          const attempt: ContentNetworkAttempt = {
            eventId: options.nextEventId(),
            requestApi: "fetch",
            method,
            destinationOrigin: dest.destinationOrigin,
            payloadType: payload.payloadType,
            bodyByteLength: payload.bodyByteLength,
            inspectionStatus:
              dest.opaqueScheme &&
              payload.inspectionStatus === "inspected_metadata"
                ? "uninspected_opaque"
                : payload.inspectionStatus,
            ...(flags.length > 0 ? { coverageFlags: flags } : {}),
            timestamp: options.now(),
            sequence: options.nextSequence(),
          };
          if (options.onAttempt(attempt, body, dest.query)) {
            const abortError = NativeDOMException
              ? new NativeDOMException(
                  "Cancelled by Pre-Submit Sniffer",
                  "AbortError",
                )
              : Object.assign(new Error("Cancelled by Pre-Submit Sniffer"), {
                  name: "AbortError",
                });
            return Promise.reject(abortError);
          }
        }
      } catch {
        // Fail open: instrumentation must never block or throw into native fetch().
      }
    }

    return Reflect.apply(originalFetch, this, args);
  };

  (wrappedFetch as typeof fetch & { [FETCH_WRAPPER_SYMBOL]?: boolean })[
    FETCH_WRAPPER_SYMBOL
  ] = true;

  try {
    options.globalRef.fetch = wrappedFetch;
  } catch {
    return {
      wrappedFetch: undefined,
      uninstall: () => undefined,
    };
  }

  return {
    wrappedFetch: wrappedFetch,
    uninstall: () => {
      active = false;
      try {
        if (options.globalRef.fetch === wrappedFetch) {
          options.globalRef.fetch = originalFetch;
        }
      } catch {
        // Ignore frozen window.fetch during teardown; wrapper remains pass-through.
      }
    },
  };
}
