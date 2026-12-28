// Page reports are untrusted. Rebuild the list from a fixed vocabulary.
const apis = ["fetch", "xhr", "sendBeacon", "websocket"];
export function coverageApis(value: unknown): string {
  if (typeof value !== "string" || !value || value.length > 32) return "";
  const parts = value.split(",");
  const known = apis.filter(api => parts.includes(api));
  return known.length === parts.length ? known.join(",") : "";
}
