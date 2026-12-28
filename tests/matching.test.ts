import { afterEach, it, expect, vi } from "vitest";
import { classify, match, matchCategories, matchDetails } from "../extension/src/instrumentation/match";
import { matchingType } from "../extension/src/shared/field-context";
import { isContentNetworkAttempt } from "../extension/src/shared/validation";

const email = "person@example.invalid";
const phone = "+919000000000";
const card = "4111111111111111";
const candidates = [
  classify("email", email, 0),
  classify("tel", phone, 0),
  classify("cc-number", card, 0),
].filter((c) => c !== null);

it("keeps locations per category across repeated, mixed and encoded values", () => {
  const body = JSON.stringify({ a: [email, email, btoa(card)], b: card });
  const query = "?" + new URLSearchParams({ e: btoa(email), n: phone }).toString();
  const result = matchDetails(body, candidates, 100, query);
  expect(result).toEqual({
    categories: ["card", "email", "phone"],
    sources: [["body", "body_base64"], ["body", "query_base64"], ["query"]],
  });
  expect(matchDetails(JSON.stringify([card, btoa(card), email]), candidates, 100, query)).toEqual(result);
  expect(matchDetails(body, candidates, 15000, query)).toEqual({ categories: [], sources: [] });
  expect(matchDetails(body, candidates, 100, "?broken=%7B")).toBeNull();
  expect(matchDetails(btoa(email), candidates, 100, query, true)).toEqual({
    categories: ["email"], sources: [["message_base64"]],
  });
});

it("normalizes only the email domain and excludes phone lookalikes", () => {
  const active = classify("email", "Person@EXAMPLE.invalid", 0);
  if (!active) throw Error("missing email");
  expect(match("Person@example.INVALID", [active], 1)).toBe("email");
  expect(match("person@example.invalid", [active], 1)).toBe("none");
  const local = classify("tel", "192168100200", 0);
  if (!local) throw Error("missing phone");
  for (const lookalike of ["192.168.100.200", "(192168100200", "192--168100200", "192168)100200"]) {
    expect(classify("tel", lookalike, 0)).toBeNull();
    expect(match(lookalike, [local], 1)).toBe("none");
  }
  expect(match("(192) 168-100200", [local], 1)).toBe("phone");
});

it("rejects incompatible or unbounded location claims and reads old reports", () => {
  const evidence = { category: "email", categories: ["email"], timing: "before", action: "observed" };
  const a = { eventId: "page_attempt", requestApi: "fetch", method: "GET", timestamp: 1, sequence: 1,
    payloadType: "none", bodyByteLength: 0, inspectionStatus: "inspected_metadata",
    destinationOrigin: "https://example.invalid", evidence };
  expect(isContentNetworkAttempt(a)).toBe(true);
  expect(isContentNetworkAttempt({ ...a, evidence: { ...evidence, sources: [["query"]] } })).toBe(true);
  for (const sources of [[], [[]], [["body"]], [["query", "query"]], [["query"], ["query"]],
    [["message"]], [[email]], [[{query: email}]], ["query"]])
    expect(isContentNetworkAttempt({ ...a, evidence: { ...evidence, sources } })).toBe(false);
  expect(isContentNetworkAttempt({ ...a, requestApi: "websocket", method: "SEND", payloadType: "text",
    bodyByteLength: 10, evidence: { ...evidence, sources: [["query"]] } })).toBe(false);
});

it("matches all three categories once in any edit order and keeps card priority", () => {
  const form = new FormData();
  for (const v of [email, phone, email, card]) form.append("item", v);
  const params = new URLSearchParams({ email, phone, card });
  for (const body of [form, params, params.toString(), JSON.stringify({ nested: [email, phone, card] })]) {
    expect(matchCategories(body, candidates, 1)).toEqual(["card", "email", "phone"]);
    expect(matchCategories(body, [...candidates].reverse(), 1)).toEqual(["card", "email", "phone"]);
    expect(matchCategories(body, candidates, 15000)).toEqual([]);
    expect(matchCategories(body, [], 1)).toEqual([]);
  }
});

it.each(["json", "encoded", "params", "form", "nested-form", "nested-params", "nested-encoded",
  "base64", "base64-json", "base64-string", "query", "query-base64-string"])("measures %s positives, negatives and expiry", (kind) => {
  const counts = { tp: 0, fp: 0, tn: 0, fn: 0, unsupported: 0 };
  for (const c of candidates) {
    for (const [raw, now, positive] of [
      [c.value, 100, true],
      ["prefix-" + c.value, 100, false],
      [c.value, 15000, false],
    ] as const) {
      const form = new FormData();
      const value = kind.startsWith("nested-") ? JSON.stringify({ contact: [raw] }) : raw;
      form.set("example", value);
      const params = new URLSearchParams({ example: value });
      const body = kind === "json" ? JSON.stringify({ nested: [raw] })
        : kind.endsWith("encoded") ? params.toString() : kind.endsWith("params") ? params : form;
      const encoded = kind.endsWith("-string") ? btoa(JSON.stringify(raw))
        : kind === "base64-json" ? btoa(JSON.stringify({ contact: [raw] }))
        : kind === "base64" ? btoa(raw) : raw;
      const matches = kind.startsWith("query")
        ? matchCategories(undefined, candidates, now, "?contact=" + encodeURIComponent(encoded))
        : matchCategories(kind.startsWith("base64") ? encoded : body, candidates, now);
      if (matches === null) counts.unsupported++;
      else if (positive) {
        if (matches.length === 1 && matches[0] === c.category) counts.tp++;
        else counts.fn++;
      } else if (matches.length) counts.fp++;
      else counts.tn++;
    }
  }
  expect(counts).toEqual({ tp: 3, tn: 6, fp: 0, fn: 0, unsupported: 0 });
});

it("accepts card grouping but rejects accounting amounts and malformed separators", () => {
  expect(match("4111-1111-1111-1111", candidates, 1)).toBe("card");
  for (const value of ["(" + card + ")", "4111.1111.1111.1111", "4111--111111111111"]) {
    expect(classify("cc-number", value, 0)).toBeNull();
    expect(match(value, candidates, 1)).toBe("none");
  }
});

it("bounds decoded JSON across query and body and avoids recursive decoding", () => {
  const payload = (count: number) => btoa(JSON.stringify(Array<string>(count).fill("a")));
  const query = "?d=" + encodeURIComponent(payload(127));
  expect(match(payload(127), candidates, 1, query)).toBe("none");
  expect(match(payload(128), candidates, 1, query)).toBeNull();
  expect(match(btoa("{broken"), candidates, 1)).toBeNull();
  expect(match(btoa(btoa(email)), candidates, 1)).toBe("none");
  expect(match(btoa(JSON.stringify({ [email]: true })), candidates, 1)).toBe("none");
  expect(match(btoa(card).slice(0, -1), candidates, 1)).toBe("none");
});

it("shares the JSON budget across all fields and never treats keys as values", () => {
  const params = new URLSearchParams({ a: JSON.stringify({ [email]: 42 }) });
  expect(matchCategories(params, candidates, 1)).toEqual([]);
  params.set("a", JSON.stringify(Array<string>(127).fill(email)));
  params.set("b", JSON.stringify(Array<string>(127).fill(phone)));
  expect(matchCategories(params, candidates, 1)).toEqual(["email", "phone"]);
  params.set("b", JSON.stringify(Array<string>(128).fill(phone)));
  expect(matchCategories(params, candidates, 1)).toBeNull();
  params.set("b", "{broken");
  expect(matchCategories(params, candidates, 1)).toBeNull();
  params.set("a", JSON.stringify({ inner: JSON.stringify({ email }) }));
  params.delete("b");
  expect(matchCategories(params, candidates, 1)).toEqual([]);
});

it("excludes pasted URLs, prose, signed amounts and decimal lookalikes", () => {
  const localPhone = classify("tel", "90000 00000", 0);
  if (!localPhone) throw Error("missing candidate");
  for (const raw of ["https://example.invalid/?to=" + email, "contact details=" + email,
    "-" + card, "41111111111111.11", "-9000000000", "90000000.00"]) {
    expect(matchCategories(raw, [...candidates, localPhone], 1)).toEqual([]);
  }
  expect(classify("tel", "-9000000000", 0)).toBeNull();
  expect(classify("cc-number", "41111111111111.11", 0)).toBeNull();
  expect(match("900.000.0000", [localPhone], 1)).toBe("phone");
  expect(match("(900) 000-0000", [localPhone], 1)).toBe("phone");
});

it("rejects partial values and marks excessive aggregate payloads unverified", () => {
  const params = new URLSearchParams({ email: "prefix" + email, value: card + "1" });
  expect(matchCategories(params, candidates, 1)).toEqual([]);
  params.append("long", "x".repeat(40000));
  params.append("more", "y".repeat(30000));
  expect(matchCategories(params, candidates, 1)).toBeNull();
  expect(matchCategories("a=b&".repeat(129), candidates, 1)).toBeNull();
});

it("keeps the field purpose before a trailing passkey hint without matching credentials", () => {
  const field = document.createElement("input");
  for (const purpose of ["email", "tel", "cc-number"]) {
    field.setAttribute("autocomplete", "section-login " + purpose + "  WebAuthn ");
    field.type = "text";
    expect(matchingType(field)).toBe(purpose);
    field.type = "password";
    expect(matchingType(field)).toBeNull();
  }
  field.type = "text";
  for (const purpose of ["username", "one-time-code", "current-password", "webauthn", "email webauthn"]) {
    field.setAttribute("autocomplete", purpose + " webauthn");
    expect(matchingType(field)).toBeNull();
  }
});

it("accepts explicit autocomplete context but excludes passwords and unrelated inputs", () => {
  const field = document.createElement("input");
  for (const token of ["email", "tel", "cc-number"]) {
    field.type = "text";
    field.setAttribute("autocomplete", "section-checkout billing " + token);
    expect(matchingType(field)).toBe(token);
    field.type = "password";
    expect(matchingType(field)).toBeNull();
  }
  field.type = "text";
  field.autocomplete = "username";
  expect(matchingType(field)).toBeNull();
});

it("validates bounded categories, edit references and primary category consistency", () => {
  const evidence = { category: "card", categories: ["card", "email"], editIds: ["evt_000001", null],
    timing: "before", action: "observed" };
  const a = { eventId: "page_attempt", requestApi: "fetch", method: "POST", timestamp: 1, sequence: 1,
    payloadType: "text", bodyByteLength: 45, inspectionStatus: "inspected_metadata",
    destinationOrigin: "https://example.invalid", evidence };
  expect(isContentNetworkAttempt(a)).toBe(true);
  for (const change of [{ categories: ["email", "card"], category: "email" },
    {categories: ["card", "card"]}, {categories: ["card", "secret"]}, {editIds: [email, null]},
    {editIds: []}, { category: "phone" }]) {
    expect(isContentNetworkAttempt({ ...a, evidence: { ...evidence, ...change } })).toBe(false);
  }
});
it("matches built-in entries without reading application iterator properties", () => {
  const candidate = classify("email", email, 0);
  if (!candidate) throw Error("missing candidate");
  for (const body of [new FormData(), new URLSearchParams()]) {
    body.set("contact", email);
    let reads = 0;
    Object.defineProperty(body, "values", {
      get() {
        reads++;
        throw Error("custom getter");
      },
    });
    expect(match(body, [candidate], 1)).toBe("email");
    body.set("contact", "unrelated");
    expect(match(body, [candidate], 1)).toBe("none");
    expect(reads).toBe(0);
  }
});
it("keeps file and entry limits when inspecting built-in entries", () => {
  const form = new FormData();
  form.append("attachment", new Blob(["fixture"]));
  expect(match(form, [], 0)).toBeNull();
  const params = new URLSearchParams();
  for (let i = 0; i < 128; i++) params.append("key", "fixture");
  expect(match(params, [], 0)).toBe("none");
  params.append("extra", "fixture");
  expect(match(params, [], 0)).toBeNull();
});
it("matches complete synthetic values and expires at 15 seconds", () => {
  const c = classify("email", email, 0);
  if (!c) throw Error("missing candidate");
  for (const body of [
    email,
    JSON.stringify({ user: [email] }),
    "address=" + encodeURIComponent(email),
    new URLSearchParams({ email }),
  ]) {
    expect(match(body, [c], 14999)).toBe("email");
    expect(match(body, [c], 15000)).toBe("none");
  }
  expect(match("prefix" + email, [c], 1)).toBe("none");
  expect(match(btoa(email), [c], 1)).toBe("email");
  expect(match(new Blob([email]), [c], 1)).toBeNull();
  expect(match("{", [c], 1)).toBeNull();
  expect(match("a".repeat(65537), [c], 1)).toBeNull();
});
it("checks field context, telephone formatting and card check digit", () => {
  expect(classify("password", email, 0)).toBeNull();
  expect(classify("text", email, 0)).toBeNull();
  expect(classify("cc-number", "4111111111111112", 0)).toBeNull();
  expect(classify("cc-number", "4111 1111 1111 1111", 0)?.category).toBe(
    "card",
  );
  const c = classify("tel", "+91 90000 00000", 0);
  if (!c) throw Error("missing candidate");
  const body = new FormData();
  body.set("value", "+919000000000");
  expect(match(body, [c], 5)).toBe("phone");
});
it("rejects page attempts carrying arbitrary evidence or body fields", () => {
  const a = {
    eventId: "page_attempt",
    requestApi: "fetch",
    method: "POST",
    destinationOrigin: "https://example.invalid",
    payloadType: "text",
    bodyByteLength: 5,
    inspectionStatus: "inspected_metadata",
    timestamp: 1,
    sequence: 1,
    evidence: { category: "email", timing: "before", action: "observed" },
  };
  expect(isContentNetworkAttempt(a)).toBe(true);
  expect(
    isContentNetworkAttempt({
      ...a,
      evidence: { ...a.evidence, value: email },
    }),
  ).toBe(false);
  expect(isContentNetworkAttempt({ ...a, body: email })).toBe(false);
  expect(
    isContentNetworkAttempt({
      ...a,
      destinationOrigin: a.destinationOrigin + "/?value=" + email,
    }),
  ).toBe(false);
});

it("accepts cancellation on supported fetch, xhr, and sendBeacon paths and rejects unsupported ones", () => {
  const base = {
    eventId: "page_attempt",
    requestApi: "fetch",
    method: "POST",
    destinationOrigin: "https://example.invalid",
    payloadType: "text",
    bodyByteLength: 5,
    inspectionStatus: "inspected_metadata",
    timestamp: 1,
    sequence: 1,
    evidence: { category: "email", timing: "before", action: "cancelled" },
  };
  expect(isContentNetworkAttempt(base)).toBe(true);
  for (const requestApi of ["xhr", "sendBeacon"])
    expect(isContentNetworkAttempt({ ...base, requestApi })).toBe(true);
  expect(isContentNetworkAttempt({ ...base, method: "GET" })).toBe(true);
  expect(isContentNetworkAttempt({ ...base, requestApi: "websocket" })).toBe(false);
  expect(isContentNetworkAttempt({ ...base, method: "OPTIONS" })).toBe(false);
  expect(
    isContentNetworkAttempt({
      ...base,
      evidence: { ...base.evidence, category: "none" },
    }),
  ).toBe(false);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("ignores page-world overrides of JSON.parse, Object.values, URLSearchParams, and FormData", () => {
  const c = classify("email", email, 0);
  if (!c) throw Error("missing candidate");
  const jsonBody = JSON.stringify({ nested: [email] });
  const encodedBody = "address=" + encodeURIComponent(email);
  const formBody = new FormData();
  formBody.set("address", email);
  const paramsBody = new URLSearchParams({ address: email });

  vi.stubGlobal("JSON", {
    ...JSON,
    parse: () => {
      throw new Error("page JSON.parse override");
    },
  });
  vi.spyOn(Object, "values").mockImplementation(() => {
    throw new Error("page Object.values override");
  });
  vi.stubGlobal("URLSearchParams", function FakeParams() {
    throw new Error("page URLSearchParams override");
  });
  vi.stubGlobal("FormData", function FakeFormData() {
    throw new Error("page FormData override");
  });

  expect(match(jsonBody, [c], 1)).toBe("email");
  expect(match(encodedBody, [c], 1)).toBe("email");
  expect(match(formBody, [c], 1)).toBe("email");
  expect(match(paramsBody, [c], 1)).toBe("email");
});

it("recognizes detailed tel autocomplete tokens consistently with field monitoring", () => {
  const field = document.createElement("input");
  field.type = "text";
  for (const token of [
    "tel-national",
    "tel-local",
    "tel-area-code",
    "shipping tel-national",
    "section-contact billing tel-local",
  ]) {
    field.setAttribute("autocomplete", token);
    expect(matchingType(field)).toBe("tel");
  }
  field.setAttribute("autocomplete", "section-contact shipping");
  expect(matchingType(field)).toBeNull();
});

it("matches URL query-string parameters and Base64-encoded JSON/URL-safe values", () => {
  const urlSafe = btoa(email).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const b64Json = btoa(JSON.stringify({ contact: [phone] }));
  expect(matchCategories(undefined, candidates, 1, "?to=" + encodeURIComponent(email))).toEqual([
    "email",
  ]);
  expect(matchCategories(undefined, candidates, 1, "?d=" + encodeURIComponent(urlSafe))).toEqual([
    "email",
  ]);
  expect(matchCategories(JSON.stringify({ payload: b64Json }), candidates, 1)).toEqual(["phone"]);
  expect(matchCategories(undefined, candidates, 1, "?prefix=" + encodeURIComponent("x" + email))).toEqual([]);
  // Invalid non-UTF8 Base64 is safely ignored without failing inspection
  expect(matchCategories("//+A", candidates, 1)).toEqual([]);
});
