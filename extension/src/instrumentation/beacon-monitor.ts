import type {
  ContentNetworkAttempt,
  NetworkCoverageFlag,
} from "../shared/types.js";
import {
  classifyRequestPayload,
  extractSafeDestinationOrigin,
  type CapturedNativeApis,
} from "./payload-classifier.js";

const BEACON_WRAPPER_SYMBOL = Symbol.for("pss.beaconWrapper.v1");

export interface BeaconMonitorOptions {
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

export interface BeaconMonitorHandle {
  readonly wrappedSendBeacon: unknown;
  readonly navigatorPrototype: object | undefined;
  readonly navigatorInstance: object | undefined;
  readonly uninstall: () => void;
}

/**
 * Instruments Navigator.prototype.sendBeacon (or navigator.sendBeacon fallback)
 * while preserving exact `this` binding, boolean return values, and exceptions.
 */
export function installBeaconMonitor(
  options: BeaconMonitorOptions,
): BeaconMonitorHandle {
  const navProto =
    typeof options.globalRef.Navigator === "function"
      ? (options.globalRef.Navigator.prototype as Navigator | undefined)
      : undefined;
  const navInstance = options.globalRef.navigator as Navigator | undefined;

  const targetObj =
    navProto !== undefined && typeof navProto.sendBeacon === "function"
      ? navProto
      : navInstance !== undefined &&
          typeof navInstance.sendBeacon === "function"
        ? navInstance
        : undefined;

  if (!targetObj || typeof targetObj.sendBeacon !== "function") {
    return {
      wrappedSendBeacon: undefined,
      navigatorPrototype: navProto,
      navigatorInstance: navInstance,
      uninstall: () => undefined,
    };
  }

  // eslint-disable-next-line @typescript-eslint/unbound-method -- Reflect.apply restores the caller's receiver
  const originalSendBeacon = targetObj.sendBeacon;
  const flaggedOriginal = originalSendBeacon as unknown as {
    [BEACON_WRAPPER_SYMBOL]?: boolean;
  };
  if (flaggedOriginal[BEACON_WRAPPER_SYMBOL] === true) {
    return {
      wrappedSendBeacon: originalSendBeacon,
      navigatorPrototype: navProto,
      navigatorInstance: navInstance,
      uninstall: () => undefined,
    };
  }

  let active = true;

  const wrappedSendBeacon = function (
    this: Navigator,
    ...args: Parameters<Navigator["sendBeacon"]>
  ): boolean {
    let cancelled = false;
    if (active && options.isEnabled()) {
      try {
        const dest = extractSafeDestinationOrigin(
          args[0],
          options.getBaseOrigin(),
          options.natives,
          { allowRequest: false },
        );
        const payload = classifyRequestPayload(args[1], options.natives);

        const flags: NetworkCoverageFlag[] = [];
        if (dest.destinationUnverified) {
          flags.push("destination_unverified");
        }

        const attempt: ContentNetworkAttempt = {
          eventId: options.nextEventId(),
          requestApi: "sendBeacon",
          method: "POST",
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
        cancelled = options.onAttempt(attempt, args[1], dest.query);
      } catch {
        // Fail open: native sendBeacon() must execute regardless of inspection error.
      }
    }

    if (cancelled) return false;

    return Reflect.apply(originalSendBeacon, this, args);
  };

  (wrappedSendBeacon as unknown as { [BEACON_WRAPPER_SYMBOL]?: boolean })[
    BEACON_WRAPPER_SYMBOL
  ] = true;

  try {
    targetObj.sendBeacon = wrappedSendBeacon as Navigator["sendBeacon"];
  } catch {
    return {
      wrappedSendBeacon: undefined,
      navigatorPrototype: navProto,
      navigatorInstance: navInstance,
      uninstall: () => undefined,
    };
  }

  return {
    wrappedSendBeacon,
    navigatorPrototype: navProto,
    navigatorInstance: navInstance,
    uninstall: () => {
      active = false;
      try {
        if (targetObj.sendBeacon === wrappedSendBeacon) {
          targetObj.sendBeacon = originalSendBeacon;
        }
      } catch {
        // Ignore frozen navigator/prototype; wrapper becomes pass-through.
      }
    },
  };
}
