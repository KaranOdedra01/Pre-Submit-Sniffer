import { getChromeRuntime } from "../shared/chrome-runtime.js";
import type {
  ExtensionRuntimeResponse,
  ExtensionStatusSnapshot,
} from "../shared/types.js";
import { isExtensionRuntimeRequest } from "../shared/validation.js";

const serviceWorkerStartedAt = Date.now();

export function createStatusSnapshot(
  manifest: Pick<chrome.runtime.Manifest, "name" | "version" | "permissions">,
  startedAt: number = serviceWorkerStartedAt,
): ExtensionStatusSnapshot {
  return {
    ok: true,
    extensionName: manifest.name,
    extensionVersion: manifest.version,
    milestone: "M0",
    monitoringActive: false,
    serviceWorkerStartedAt: startedAt,
    permissionsDeclared: manifest.permissions ?? [],
  };
}

export function handleRuntimeMessage(
  message: unknown,
  sender: chrome.runtime.MessageSender,
  runtimeId: string | undefined,
  manifest: Pick<chrome.runtime.Manifest, "name" | "version" | "permissions">,
  startedAt: number = serviceWorkerStartedAt,
): ExtensionRuntimeResponse {
  if (runtimeId !== undefined && sender.id !== runtimeId) {
    return {
      ok: false,
      errorCode: "INVALID_REQUEST",
      message: "Rejected message from an untrusted sender.",
    };
  }

  if (!isExtensionRuntimeRequest(message)) {
    return {
      ok: false,
      errorCode: "INVALID_REQUEST",
      message: "Unsupported or malformed runtime request.",
    };
  }

  return createStatusSnapshot(manifest, startedAt);
}

export function registerServiceWorkerListeners(): void {
  const runtime = getChromeRuntime();
  if (!runtime) {
    return;
  }

  runtime.onMessage.addListener(
    (
      message: unknown,
      sender: chrome.runtime.MessageSender,
      sendResponse: (response: ExtensionRuntimeResponse) => void,
    ) => {
      try {
        const manifest = runtime.getManifest();
        const response = handleRuntimeMessage(
          message,
          sender,
          runtime.id,
          manifest,
        );
        sendResponse(response);
      } catch {
        sendResponse({
          ok: false,
          errorCode: "INTERNAL_ERROR",
          message: "Failed to gather extension status.",
        });
      }
      return false;
    },
  );
}

registerServiceWorkerListeners();
