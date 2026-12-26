import { MAX_DESTINATION_ORIGIN_LENGTH } from "../shared/types.js";

const SYNTHETIC_FIELD_ID_PATTERN = /^f_[1-9]\d{0,7}$/;
const ALLOWED_NETWORK_DESTINATION_PROTOCOLS: ReadonlySet<string> = new Set([
  "http:",
  "https:",
  "ws:",
  "wss:",
]);

/**
 * Extracts a normalized HTTP/HTTPS origin (`scheme://host[:port]`) from a URL.
 * Strips paths, query strings, fragments, and embedded credentials.
 * Returns null for invalid URLs or non-HTTP(S) schemes (e.g. chrome:, about:, data:, file:).
 */
export function toPageOrigin(rawUrl: string): string | null {
  if (rawUrl.length === 0 || rawUrl.trim() !== rawUrl) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }

  if (parsed.origin === "null" || parsed.host.length === 0) {
    return null;
  }

  return parsed.origin;
}

/**
 * Checks that a string is already a canonical HTTP/HTTPS origin with no path,
 * trailing slash, query string, fragment, or URL credentials.
 */
export function isNormalizedPageOrigin(value: string): boolean {
  if (value.length === 0 || value.trim() !== value) {
    return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }

  return (
    (parsed.protocol === "http:" || parsed.protocol === "https:") &&
    parsed.origin !== "null" &&
    parsed.username === "" &&
    parsed.password === "" &&
    parsed.pathname === "/" &&
    parsed.search === "" &&
    parsed.hash === "" &&
    parsed.origin === value
  );
}

/**
 * Extracts a canonical HTTP(S)/WS(S) destination origin (`scheme://host[:port]`)
 * from a URL, stripping paths, queries, fragments, and embedded credentials.
 * Returns null for invalid URLs, excessive lengths, opaque origins, or
 * non-network schemes (e.g. data:, blob:, file:, javascript:, chrome:).
 */
export function toNetworkDestinationOrigin(rawUrl: string): string | null {
  if (rawUrl.length === 0 || rawUrl.trim() !== rawUrl) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }

  if (!ALLOWED_NETWORK_DESTINATION_PROTOCOLS.has(parsed.protocol)) {
    return null;
  }

  if (parsed.origin === "null" || parsed.host.length === 0) {
    return null;
  }

  if (parsed.origin.length > MAX_DESTINATION_ORIGIN_LENGTH) {
    return null;
  }

  return parsed.origin;
}

/**
 * Validates that a string is already a canonical HTTP(S)/WS(S) origin with no
 * paths, trailing slash, query string, fragment, credentials, or excess length.
 */
export function isNormalizedNetworkDestinationOrigin(
  value: unknown,
): value is string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > MAX_DESTINATION_ORIGIN_LENGTH ||
    value.trim() !== value
  ) {
    return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }

  return (
    ALLOWED_NETWORK_DESTINATION_PROTOCOLS.has(parsed.protocol) &&
    parsed.origin !== "null" &&
    parsed.username === "" &&
    parsed.password === "" &&
    parsed.pathname === "/" &&
    parsed.search === "" &&
    parsed.hash === "" &&
    parsed.origin === value
  );
}

/**
 * Checks whether a normalized origin uses the default port for its HTTP(S) scheme.
 * Chrome host match patterns cannot restrict permissions to a specific non-default port.
 */
export function isDefaultPortOrigin(pageOrigin: string): boolean {
  if (!isNormalizedPageOrigin(pageOrigin)) {
    return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(pageOrigin);
  } catch {
    return false;
  }

  return parsed.port === "";
}

/**
 * Converts a validated normalized default-port HTTP/HTTPS origin into a Chrome
 * host match pattern (`origin/*`) for per-origin optional_host_permissions.
 * Returns null for non-default ports because Chrome match patterns cannot
 * restrict grants to a single port.
 */
export function toOriginMatchPattern(pageOrigin: string): string | null {
  if (!isDefaultPortOrigin(pageOrigin)) {
    return null;
  }
  return `${pageOrigin}/*`;
}

/**
 * Validates that a field identifier uses the non-PII synthetic format (`f_<n>`).
 */
export function isSyntheticFieldId(value: string): boolean {
  return SYNTHETIC_FIELD_ID_PATTERN.test(value);
}

/**
 * Creates a deterministic synthetic field identifier from a 1-based counter.
 */
export function createSyntheticFieldId(index: number): string {
  if (!Number.isInteger(index) || index < 1 || index > 99_999_999) {
    throw new RangeError("Synthetic field index must be a positive integer.");
  }
  return `f_${String(index)}`;
}
