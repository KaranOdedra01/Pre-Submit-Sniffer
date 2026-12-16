import { afterEach, describe, expect, it, vi } from "vitest";
import {
  handleRuntimeMessage,
  registerServiceWorkerListeners,
} from "../extension/src/background/service-worker.js";
import {
  isExtensionRuntimeRequest,
  isExtensionRuntimeResponse,
} from "../extension/src/shared/validation.js";

const mockManifest = {
  name: "Pre-Submit Sniffer",
  version: "0.1.0",
  permissions: [] as string[],
};

describe("M0 runtime message validation and service worker handler", () => {
  it("accepts a valid GET_EXTENSION_STATUS request from the extension", () => {
    const request = { type: "GET_EXTENSION_STATUS" };
    expect(isExtensionRuntimeRequest(request)).toBe(true);

    const response = handleRuntimeMessage(
      request,
      { id: "ext-id-1" },
      "ext-id-1",
      mockManifest,
      1_700_000_000_000,
    );

    expect(isExtensionRuntimeResponse(response)).toBe(true);
    expect(response).toEqual({
      ok: true,
      extensionName: "Pre-Submit Sniffer",
      extensionVersion: "0.1.0",
      milestone: "M0",
      monitoringActive: false,
      serviceWorkerStartedAt: 1_700_000_000_000,
      permissionsDeclared: [],
    });
  });

  it("rejects untrusted or missing sender IDs", () => {
    const mismatched = handleRuntimeMessage(
      { type: "GET_EXTENSION_STATUS" },
      { id: "other-extension" },
      "ext-id-1",
      mockManifest,
    );
    const missing = handleRuntimeMessage(
      { type: "GET_EXTENSION_STATUS" },
      {},
      "ext-id-1",
      mockManifest,
    );

    expect(isExtensionRuntimeResponse(mismatched)).toBe(true);
    expect(mismatched).toEqual({
      ok: false,
      errorCode: "INVALID_REQUEST",
      message: "Rejected message from an untrusted sender.",
    });
    expect(missing).toEqual({
      ok: false,
      errorCode: "INVALID_REQUEST",
      message: "Rejected message from an untrusted sender.",
    });
  });

  it("rejects malformed or unknown runtime requests", () => {
    expect(isExtensionRuntimeRequest(null)).toBe(false);
    expect(isExtensionRuntimeRequest([])).toBe(false);
    expect(isExtensionRuntimeRequest("GET_EXTENSION_STATUS")).toBe(false);
    expect(isExtensionRuntimeRequest({ type: "UNKNOWN_ACTION" })).toBe(false);

    const response = handleRuntimeMessage(
      { type: "UNKNOWN_ACTION" },
      { id: "ext-id-1" },
      "ext-id-1",
      mockManifest,
    );

    expect(response).toEqual({
      ok: false,
      errorCode: "INVALID_REQUEST",
      message: "Unsupported or malformed runtime request.",
    });
  });

  it("accepts valid error responses and rejects malformed responses in type guard", () => {
    expect(
      isExtensionRuntimeResponse({
        ok: false,
        errorCode: "INTERNAL_ERROR",
        message: "Failed to gather extension status.",
      }),
    ).toBe(true);

    expect(
      isExtensionRuntimeResponse({
        ok: true,
        extensionName: "Pre-Submit Sniffer",
        extensionVersion: "0.1.0",
        milestone: "M0",
        monitoringActive: false,
        serviceWorkerStartedAt: Number.NaN,
        permissionsDeclared: [],
      }),
    ).toBe(false);

    expect(
      isExtensionRuntimeResponse({
        ok: false,
        errorCode: "UNKNOWN",
        message: "bad",
      }),
    ).toBe(false);
  });

  describe("registerServiceWorkerListeners", () => {
    afterEach(() => {
      delete (globalThis as { chrome?: unknown }).chrome;
    });

    it("responds synchronously and handles internal errors safely", () => {
      type Listener = (
        message: unknown,
        sender: chrome.runtime.MessageSender,
        sendResponse: (response: unknown) => void,
      ) => boolean;

      let registeredListener: Listener | undefined;
      const getManifest = vi.fn(() => mockManifest);

      (globalThis as { chrome?: unknown }).chrome = {
        runtime: {
          id: "ext-id-1",
          getManifest,
          onMessage: {
            addListener: (listener: Listener) => {
              registeredListener = listener;
            },
          },
        },
      };

      registerServiceWorkerListeners();
      expect(registeredListener).toBeDefined();

      const sendResponse = vi.fn();
      const keepChannelOpen = registeredListener?.(
        { type: "GET_EXTENSION_STATUS" },
        { id: "ext-id-1" },
        sendResponse,
      );

      expect(keepChannelOpen).toBe(false);
      expect(sendResponse).toHaveBeenCalledWith(
        expect.objectContaining({
          ok: true,
          extensionName: "Pre-Submit Sniffer",
          milestone: "M0",
          monitoringActive: false,
        }),
      );

      getManifest.mockImplementationOnce(() => {
        throw new Error("manifest error");
      });
      const errorResponse = vi.fn();
      registeredListener?.(
        { type: "GET_EXTENSION_STATUS" },
        { id: "ext-id-1" },
        errorResponse,
      );
      expect(errorResponse).toHaveBeenCalledWith({
        ok: false,
        errorCode: "INTERNAL_ERROR",
        message: "Failed to gather extension status.",
      });
    });
  });
});
