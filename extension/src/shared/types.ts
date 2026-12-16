export type ExtensionRuntimeRequest = {
  readonly type: "GET_EXTENSION_STATUS";
};

export interface ExtensionStatusSnapshot {
  readonly ok: true;
  readonly extensionName: string;
  readonly extensionVersion: string;
  readonly milestone: "M0";
  readonly monitoringActive: false;
  readonly serviceWorkerStartedAt: number;
  readonly permissionsDeclared: readonly string[];
}

export interface ExtensionErrorResponse {
  readonly ok: false;
  readonly errorCode: "INVALID_REQUEST" | "INTERNAL_ERROR";
  readonly message: string;
}

export type ExtensionRuntimeResponse =
  | ExtensionStatusSnapshot
  | ExtensionErrorResponse;
