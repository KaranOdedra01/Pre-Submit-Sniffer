import { toNetworkDestinationOrigin } from "../security/redaction.js";
import type {
  NetworkHttpMethod,
  NetworkInspectionStatus,
  NetworkPayloadType,
} from "../shared/types.js";

const ALLOWED_METHODS: ReadonlySet<NetworkHttpMethod> = new Set([
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
  "OPTIONS",
]);

const MAX_EXACT_TEXT_UTF8_CHARS = 131_072;
const utf8Encoder = new TextEncoder();

export interface CapturedNativeApis {
  readonly URLCtor: typeof URL | undefined;
  readonly urlHrefGetter: ((this: URL) => string) | undefined;
  readonly RequestCtor: typeof Request | undefined;
  readonly requestUrlGetter: ((this: Request) => string) | undefined;
  readonly requestMethodGetter: ((this: Request) => string) | undefined;
  readonly requestBodyGetter:
    | ((this: Request) => ReadableStream<Uint8Array> | null)
    | undefined;
  readonly requestBodyUsedGetter: ((this: Request) => boolean) | undefined;
  readonly FormDataCtor: typeof FormData | undefined;
  readonly URLSearchParamsCtor: typeof URLSearchParams | undefined;
  readonly ArrayBufferCtor: typeof ArrayBuffer | undefined;
  readonly arrayBufferByteLengthGetter:
    | ((this: ArrayBuffer) => number)
    | undefined;
  readonly typedArrayByteLengthGetter:
    | ((this: ArrayBufferView) => number)
    | undefined;
  readonly dataViewByteLengthGetter: ((this: DataView) => number) | undefined;
  readonly BlobCtor: typeof Blob | undefined;
  readonly blobSizeGetter: ((this: Blob) => number) | undefined;
  readonly ReadableStreamCtor: typeof ReadableStream | undefined;
  readonly streamLockedGetter:
    | ((this: ReadableStream<unknown>) => boolean)
    | undefined;
}

export interface DestinationExtractionResult {
  readonly destinationOrigin: string | null;
  readonly destinationUnverified: boolean;
  readonly opaqueScheme: boolean;
  readonly query?: string;
}

export interface PayloadClassificationResult {
  readonly payloadType: NetworkPayloadType;
  readonly bodyByteLength: number | null;
  readonly inspectionStatus: NetworkInspectionStatus;
}

// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- native descriptor types vary by receiver and result
function getSafeGetter<TThis, TRet>(
  proto: object | undefined,
  prop: string,
): ((this: TThis) => TRet) | undefined {
  if (!proto) {
    return undefined;
  }
  try {
    const desc = Object.getOwnPropertyDescriptor(proto, prop);
    if (typeof desc?.get === "function") {
      // eslint-disable-next-line @typescript-eslint/unbound-method -- getter is invoked via call with the original receiver
      return desc.get as (this: TThis) => TRet;
    }
  } catch {
    return undefined;
  }
  return undefined;
}

/**
 * Captures native built-in constructors and prototype getters at installation
 * time so subsequent metadata reads avoid invoking page-replaced getters or
 * arbitrary object coercion methods.
 */
export function captureNativeApis(
  globalRef: typeof globalThis = globalThis,
): CapturedNativeApis {
  const URLCtor =
    typeof globalRef.URL === "function" ? globalRef.URL : undefined;
  const RequestCtor =
    typeof globalRef.Request === "function" ? globalRef.Request : undefined;
  const FormDataCtor =
    typeof globalRef.FormData === "function" ? globalRef.FormData : undefined;
  const URLSearchParamsCtor =
    typeof globalRef.URLSearchParams === "function"
      ? globalRef.URLSearchParams
      : undefined;
  const ArrayBufferCtor =
    typeof globalRef.ArrayBuffer === "function"
      ? globalRef.ArrayBuffer
      : undefined;
  const Uint8ArrayCtor =
    typeof globalRef.Uint8Array === "function"
      ? globalRef.Uint8Array
      : undefined;
  const typedArrayProto = Uint8ArrayCtor
    ? (Object.getPrototypeOf(Uint8ArrayCtor.prototype) as object | null)
    : null;
  const DataViewCtor =
    typeof globalRef.DataView === "function" ? globalRef.DataView : undefined;
  const BlobCtor =
    typeof globalRef.Blob === "function" ? globalRef.Blob : undefined;
  const ReadableStreamCtor =
    typeof globalRef.ReadableStream === "function"
      ? globalRef.ReadableStream
      : undefined;

  return {
    URLCtor,
    urlHrefGetter: getSafeGetter<URL, string>(URLCtor?.prototype, "href"),
    RequestCtor,
    requestUrlGetter: getSafeGetter<Request, string>(
      RequestCtor?.prototype,
      "url",
    ),
    requestMethodGetter: getSafeGetter<Request, string>(
      RequestCtor?.prototype,
      "method",
    ),
    requestBodyGetter: getSafeGetter<
      Request,
      ReadableStream<Uint8Array> | null
    >(RequestCtor?.prototype, "body"),
    requestBodyUsedGetter: getSafeGetter<Request, boolean>(
      RequestCtor?.prototype,
      "bodyUsed",
    ),
    FormDataCtor,
    URLSearchParamsCtor,
    ArrayBufferCtor,
    arrayBufferByteLengthGetter: getSafeGetter<ArrayBuffer, number>(
      ArrayBufferCtor?.prototype as object | undefined,
      "byteLength",
    ),
    typedArrayByteLengthGetter: getSafeGetter<ArrayBufferView, number>(
      typedArrayProto ?? undefined,
      "byteLength",
    ),
    dataViewByteLengthGetter: getSafeGetter<DataView, number>(
      DataViewCtor?.prototype as object | undefined,
      "byteLength",
    ),
    BlobCtor,
    blobSizeGetter: getSafeGetter<Blob, number>(BlobCtor?.prototype, "size"),
    ReadableStreamCtor,
    streamLockedGetter: getSafeGetter<ReadableStream<unknown>, boolean>(
      ReadableStreamCtor?.prototype,
      "locked",
    ),
  };
}

/**
 * Normalizes a candidate HTTP method without coercing arbitrary objects via toString().
 */
export function normalizeHttpMethod(
  rawMethod: unknown,
  fallback: NetworkHttpMethod,
): NetworkHttpMethod {
  if (rawMethod === undefined) {
    return fallback;
  }
  if (typeof rawMethod !== "string") {
    return "OTHER";
  }
  const upper = rawMethod.toUpperCase();
  if (!/^[A-Za-z]+$/.test(rawMethod)) return "OTHER";
  return ALLOWED_METHODS.has(upper as NetworkHttpMethod)
    ? (upper as NetworkHttpMethod)
    : "OTHER";
}

/**
 * Safely extracts and normalizes a network destination origin from a request
 * target without invoking arbitrary object toString(), valueOf(), or Symbol coercion.
 * Returns destinationOrigin: null with destinationUnverified: true on any failure.
 */
export function extractSafeDestinationOrigin(
  rawTarget: unknown,
  baseOrigin: string | null,
  natives: CapturedNativeApis,
  options: { readonly allowRequest: boolean },
): DestinationExtractionResult {
  if (!natives.URLCtor) {
    return {
      destinationOrigin: null,
      destinationUnverified: true,
      opaqueScheme: false,
    };
  }

  let candidateUrl: string | null = null;
  try {
    if (typeof rawTarget === "string") {
      candidateUrl = rawTarget;
    } else if (
      rawTarget !== null &&
      typeof rawTarget === "object" &&
      rawTarget instanceof natives.URLCtor &&
      natives.urlHrefGetter !== undefined
    ) {
      const href = natives.urlHrefGetter.call(rawTarget);
      if (typeof href === "string") {
        candidateUrl = href;
      }
    } else if (
      options.allowRequest &&
      natives.RequestCtor !== undefined &&
      rawTarget !== null &&
      typeof rawTarget === "object" &&
      rawTarget instanceof natives.RequestCtor &&
      natives.requestUrlGetter !== undefined
    ) {
      const reqUrl = natives.requestUrlGetter.call(rawTarget);
      if (typeof reqUrl === "string") {
        candidateUrl = reqUrl;
      }
    }
  } catch {
    return {
      destinationOrigin: null,
      destinationUnverified: true,
      opaqueScheme: false,
    };
  }

  if (candidateUrl === null) {
    return {
      destinationOrigin: null,
      destinationUnverified: true,
      opaqueScheme: false,
    };
  }

  try {
    // Let the URL parser decide which whitespace belongs to the path.
    const parsed =
      baseOrigin !== null
        ? new natives.URLCtor(candidateUrl, baseOrigin)
        : new natives.URLCtor(candidateUrl);

    const destinationOrigin = toNetworkDestinationOrigin(parsed.href);
    if (destinationOrigin === null) {
      return {
        destinationOrigin: null,
        destinationUnverified: true,
        opaqueScheme: true,
      };
    }

    return {
      destinationOrigin,
      destinationUnverified: false,
      opaqueScheme: false,
      ...(parsed.search.length > 1 ? { query: parsed.search } : {}),
    };
  } catch {
    return {
      destinationOrigin: null,
      destinationUnverified: true,
      opaqueScheme: false,
    };
  }
}

/**
 * Classifies request body metadata synchronously without consuming ReadableStreams,
 * reading Blob contents, enumerating FormData/URLSearchParams keys, or parsing payload values.
 */
export function classifyRequestPayload(
  body: unknown,
  natives: CapturedNativeApis,
): PayloadClassificationResult {
  if (body === undefined || body === null) {
    return {
      payloadType: "none",
      bodyByteLength: 0,
      inspectionStatus: "inspected_metadata",
    };
  }

  if (typeof body === "string") {
    const byteLength =
      body.length <= MAX_EXACT_TEXT_UTF8_CHARS
        ? utf8Encoder.encode(body).byteLength
        : null;
    return {
      payloadType: /^[\s]*[\[{]/.test(body) ? "json_like" : "text",
      bodyByteLength: byteLength,
      inspectionStatus: "inspected_metadata",
    };
  }

  if (typeof body !== "object") {
    return {
      payloadType: "unsupported",
      bodyByteLength: null,
      inspectionStatus: "uninspected_opaque",
    };
  }

  try {
    if (
      natives.URLSearchParamsCtor !== undefined &&
      body instanceof natives.URLSearchParamsCtor
    ) {
      return {
        payloadType: "url_search_params",
        bodyByteLength: null,
        inspectionStatus: "inspected_metadata",
      };
    }

    if (
      natives.FormDataCtor !== undefined &&
      body instanceof natives.FormDataCtor
    ) {
      return {
        payloadType: "form_data",
        bodyByteLength: null,
        inspectionStatus: "inspected_metadata",
      };
    }

    if (
      natives.ReadableStreamCtor !== undefined &&
      body instanceof natives.ReadableStreamCtor
    ) {
      let locked = false;
      if (natives.streamLockedGetter !== undefined) {
        try {
          locked = natives.streamLockedGetter.call(body);
        } catch {
          return {
            payloadType: "readable_stream",
            bodyByteLength: null,
            inspectionStatus: "uninspected_error",
          };
        }
      }
      return {
        payloadType: "readable_stream",
        bodyByteLength: null,
        inspectionStatus: locked ? "uninspected_locked" : "uninspected_stream",
      };
    }

    if (natives.BlobCtor !== undefined && body instanceof natives.BlobCtor) {
      let size: number | null = null;
      if (natives.blobSizeGetter !== undefined) {
        try {
          const rawSize = natives.blobSizeGetter.call(body);
          if (
            typeof rawSize === "number" &&
            Number.isInteger(rawSize) &&
            rawSize >= 0
          ) {
            size = rawSize;
          }
        } catch {
          size = null;
        }
      }
      return {
        payloadType: "blob",
        bodyByteLength: size,
        inspectionStatus: "uninspected_binary",
      };
    }

    if (
      natives.ArrayBufferCtor !== undefined &&
      body instanceof natives.ArrayBufferCtor
    ) {
      let byteLength: number | null = null;
      if (natives.arrayBufferByteLengthGetter !== undefined) {
        try {
          const rawLength = natives.arrayBufferByteLengthGetter.call(body);
          if (
            typeof rawLength === "number" &&
            Number.isInteger(rawLength) &&
            rawLength >= 0
          ) {
            byteLength = rawLength;
          }
        } catch {
          byteLength = null;
        }
      }
      return {
        payloadType: "array_buffer",
        bodyByteLength: byteLength,
        inspectionStatus: "uninspected_binary",
      };
    }

    if (
      natives.ArrayBufferCtor !== undefined &&
      typeof natives.ArrayBufferCtor.isView === "function" &&
      natives.ArrayBufferCtor.isView(body)
    ) {
      let byteLength: number | null = null;
      try {
        const rawLength =
          typeof DataView === "function" && body instanceof DataView
            ? natives.dataViewByteLengthGetter?.call(body)
            : natives.typedArrayByteLengthGetter?.call(body);
        if (
          typeof rawLength === "number" &&
          Number.isInteger(rawLength) &&
          rawLength >= 0
        ) {
          byteLength = rawLength;
        }
      } catch {
        byteLength = null;
      }
      return {
        payloadType: "array_buffer",
        bodyByteLength: byteLength,
        inspectionStatus: "uninspected_binary",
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
    payloadType: "unsupported",
    bodyByteLength: null,
    inspectionStatus: "uninspected_opaque",
  };
}
