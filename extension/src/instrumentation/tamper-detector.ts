export interface TamperTargets {
  readonly globalRef: typeof globalThis;
  readonly expectedFetch?: unknown;
  readonly expectedXhrOpen?: unknown;
  readonly expectedXhrSend?: unknown;
  readonly xhrPrototype?: object | undefined;
  readonly expectedSendBeacon?: unknown;
  readonly navigatorPrototype?: object | undefined;
  readonly navigatorInstance?: object | undefined;
  readonly expectedPostMessage?: unknown;
}

export interface TamperDetector {
  isTampered(): boolean;
}

/**
 * Checks whether installed MAIN-world wrappers or window.postMessage have been
 * replaced or obscured by page scripts. Fails safely as tampered if getters throw.
 */
export function createTamperDetector(targets: TamperTargets): TamperDetector {
  return {
    isTampered(): boolean {
      try {
        if (
          targets.expectedFetch !== undefined &&
          targets.globalRef.fetch !== targets.expectedFetch
        ) {
          return true;
        }

        if (targets.xhrPrototype !== undefined) {
          if (targets.globalRef.XMLHttpRequest.prototype !== targets.xhrPrototype) return true;
          const protoRecord = targets.xhrPrototype as {
            open?: unknown;
            send?: unknown;
          };
          if (
            targets.expectedXhrOpen !== undefined &&
            protoRecord.open !== targets.expectedXhrOpen
          ) {
            return true;
          }
          if (
            targets.expectedXhrSend !== undefined &&
            protoRecord.send !== targets.expectedXhrSend
          ) {
            return true;
          }
        }

        if (targets.expectedSendBeacon !== undefined) {
          const currentProtoBeacon =
            targets.navigatorPrototype !== undefined
              ? (targets.navigatorPrototype as { sendBeacon?: unknown })
                  .sendBeacon
              : undefined;
          const currentInstanceBeacon =
            targets.navigatorInstance !== undefined
              ? (targets.navigatorInstance as { sendBeacon?: unknown })
                  .sendBeacon
              : undefined;
          if ((targets.navigatorInstance !== undefined && currentInstanceBeacon !== targets.expectedSendBeacon) ||
              (currentProtoBeacon !== undefined && currentProtoBeacon !== targets.expectedSendBeacon)) {
            return true;
          }
        }

        if (
          targets.expectedPostMessage !== undefined &&
          typeof targets.globalRef.postMessage === "function" &&
          targets.globalRef.postMessage !== targets.expectedPostMessage
        ) {
          return true;
        }
      } catch {
        return true;
      }
      return false;
    },
  };
}
