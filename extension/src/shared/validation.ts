import type {
  ExtensionRuntimeRequest,
  ExtensionRuntimeResponse,
} from "./types.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

export function isExtensionRuntimeRequest(
  value: unknown,
): value is ExtensionRuntimeRequest {
  if (!isRecord(value)) {
    return false;
  }
  return value["type"] === "GET_EXTENSION_STATUS";
}

export function isExtensionRuntimeResponse(
  value: unknown,
): value is ExtensionRuntimeResponse {
  if (!isRecord(value)) {
    return false;
  }

  if (value["ok"] === true) {
    return (
      typeof value["extensionName"] === "string" &&
      typeof value["extensionVersion"] === "string" &&
      value["milestone"] === "M0" &&
      value["monitoringActive"] === false &&
      typeof value["serviceWorkerStartedAt"] === "number" &&
      Number.isFinite(value["serviceWorkerStartedAt"]) &&
      isStringArray(value["permissionsDeclared"])
    );
  }

  if (value["ok"] === false) {
    return (
      (value["errorCode"] === "INVALID_REQUEST" ||
        value["errorCode"] === "INTERNAL_ERROR") &&
      typeof value["message"] === "string"
    );
  }

  return false;
}
