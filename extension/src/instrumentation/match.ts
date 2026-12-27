import type { MatchCategory, MatchEvidence } from "../shared/types";

type Category = MatchEvidence["category"];
export interface Candidate {
  category: Exclude<Category, "none">;
  value: string;
  expires: number;
}

function luhn(digits: string) {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let n = Number(digits[i]);
    if ((digits.length - i) % 2 === 0) n *= 2;
    sum += n > 9 ? n - 9 : n;
  }
  return sum % 10 === 0;
}

function normalizedCard(text: string): string | null {
  // Telephone punctuation and accounting negatives are not card separators.
  return text.length <= 254 && /^\d+(?:[ -]\d+)*$/.test(text)
    ? text.replace(/[ -]/g, "")
    : null;
}

// Preserve grouped telephone punctuation but avoid signed amounts and decimals.
function normalizedNumber(text: string): string | null {
  if (text.length > 254 || !/^\+?[\d(][\d ().-]*[\d)]$/.test(text) ||
      /^\+?\d+\.\d+$/.test(text)) return null;
  return text.replace(/[ ().-]/g, "");
}

export function classify(
  type: string,
  raw: string,
  now: number,
): Candidate | null {
  const text = raw.trim();
  if (text.length > 254) return null;
  const expires = now + 15000;
  if (type === "email" && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(text))
    return { category: "email", value: text, expires };
  const value = type === "cc-number" ? normalizedCard(text) : normalizedNumber(text);
  if (!value) return null;
  if (type === "tel" && /^\+?[0-9]{10,15}$/.test(value))
    return { category: "phone", value, expires };
  if (
    type === "cc-number" &&
    /^\d{13,19}$/.test(value) &&
    new Set(value).size > 1 &&
    luhn(value)
  )
    return { category: "card", value, expires };
  return null;
}

// Read prototype data descriptors once. Never consult an instance's values
// property, which can run arbitrary application code before native dispatch.
function captureValues<T>(ctor: { prototype: object } | undefined) {
  try {
    if (!ctor) return undefined;
    const method: unknown = Object.getOwnPropertyDescriptor(ctor.prototype, "values")?.value;
    return typeof method === "function"
      ? (method as (this: object) => Iterable<T>)
      : undefined;
  } catch {
    return undefined;
  }
}
const NativeFormData =
  typeof globalThis.FormData === "function" ? globalThis.FormData : undefined;
const NativeURLSearchParams =
  typeof globalThis.URLSearchParams === "function"
    ? globalThis.URLSearchParams
    : undefined;
const nativeJsonParse =
  typeof JSON.parse === "function" ? JSON.parse.bind(JSON) : undefined;
const nativeObjectValues =
  typeof Object.values === "function" ? Object.values.bind(Object) : undefined;
const nativeAtob =
  typeof globalThis.atob === "function"
    ? globalThis.atob.bind(globalThis)
    : undefined;
const utf8Decoder = new TextDecoder("utf-8", { fatal: true });

const formValues = captureValues<FormDataEntryValue>(NativeFormData);
const paramValues = captureValues<string>(NativeURLSearchParams);

function tryDecodeBase64(raw: string): string | undefined {
  if (!nativeAtob) return;
  const trimmed = raw.trim();
  if (
    trimmed.length < 8 ||
    trimmed.length > 4096 ||
    trimmed.length % 4 === 1 ||
    (trimmed.includes("=") && trimmed.length % 4 !== 0) ||
    !/^(?:[A-Za-z0-9+/]+|[A-Za-z0-9_-]+)={0,2}$/.test(trimmed)
  ) {
    return;
  }
  const normalized = trimmed.replace(/-/g, "+").replace(/_/g, "/");
  const pad = normalized.length % 4;
  const padded = pad === 0 ? normalized : normalized + "=".repeat(4 - pad);
  try {
    const binary = nativeAtob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return utf8Decoder.decode(bytes);
  } catch {
    return;
  }
}

// Decode at most one JSON layer per form value. Documents in each collection
// share a traversal budget. Keys and numeric JSON literals never become matches.
function collectValues(entries: Iterable<unknown>, jsonRoot = false, budget = { nodes: 256 }): string[] | null {
  const values: string[] = [];
  let remaining = 65536;
  let count = 0;
  for (const entry of entries) {
    if (++count > 128 || typeof entry !== "string" || entry.length > remaining) return null;
    remaining -= entry.length;
    if (!jsonRoot && !/^\s*[\[{]/.test(entry)) {
      values.push(entry);
      continue;
    }
    if (!nativeJsonParse || !nativeObjectValues) return null;
    const stack: unknown[] = [nativeJsonParse(entry) as unknown];
    while (stack.length) {
      if (--budget.nodes < 0) return null;
      const value = stack.pop();
      if (typeof value === "string") values.push(value);
      else if (value && typeof value === "object") {
        const children = nativeObjectValues(value as Record<string, unknown>);
        if (children.length + stack.length > budget.nodes) return null;
        stack.push(...children);
      }
    }
  }
  return values;
}

function scalars(body: unknown): string[] | null {
  if (NativeFormData && body instanceof NativeFormData) {
    if (!formValues) return null;
    return collectValues(formValues.call(body));
  }
  if (NativeURLSearchParams && body instanceof NativeURLSearchParams) {
    if (!paramValues) return null;
    return collectValues(paramValues.call(body));
  }
  if (typeof body !== "string" || body.length > 65536) return null;
  if (/^\s*[{"[]/.test(body)) return collectValues([body], true);
  // A pasted URL or a sentence with an equals sign is not a form body.
  if (body.includes("=") && body.split("&").every(pair =>
    !pair || /^[^\s/?#:=&]*=/.test(pair))) {
    if (!NativeURLSearchParams || !paramValues) return null;
    const decoded = collectValues(paramValues.call(new NativeURLSearchParams(body)));
    return decoded && [body, ...decoded];
  }
  return [body];
}

function queryScalars(query?: string): string[] | null {
  if (typeof query !== "string" || query.length <= 1 || !query.startsWith("?")) {
    return [];
  }
  if (query.length > 65536 || !NativeURLSearchParams || !paramValues) {
    return null;
  }
  return collectValues(paramValues.call(new NativeURLSearchParams(query.slice(1))));
}

export function matchCategories(
  body: unknown,
  candidates: Iterable<Candidate>,
  now: number,
  query?: string,
): MatchCategory[] | null {
  try {
    const bodyValues = body === undefined || body === null ? [] : scalars(body);
    if (!bodyValues) return null;
    const queryValues = queryScalars(query);
    if (!queryValues) return null;
    const combined = [...bodyValues, ...queryValues];
    const expanded = [...combined];
    // A single budget for all Base64 JSON documents across body and query.
    const decodedBudget = { nodes: 256 };
    for (const v of combined) {
      const decoded = tryDecodeBase64(v);
      if (decoded === undefined) continue;
      if (!/^\s*[{"[]/.test(decoded)) expanded.push(decoded);
      else {
        const parsed = collectValues([decoded], true, decodedBudget);
        if (!parsed) return null;
        expanded.push(...parsed);
      }
    }
    const strings = new Set(expanded.map((v) => v.trim()));
    const numbers = new Set([...strings].map(normalizedNumber));
    const cards = new Set([...strings].map(normalizedCard));
    const found = new Set<MatchCategory>();
    for (const c of candidates) {
      const values = c.category === "email" ? strings : c.category === "card" ? cards : numbers;
      if (now < c.expires && values.has(c.value))
        found.add(c.category);
    }
    // Preserve the primary category for older views and prioritize card risk.
    return (["card", "email", "phone"] as const).filter((c) => found.has(c));
  } catch {
    return null;
  }
}

export function match(
  body: unknown,
  candidates: Iterable<Candidate>,
  now: number,
  query?: string,
): Category | null {
  const result = matchCategories(body, candidates, now, query);
  return result === null ? null : result[0] ?? "none";
}
