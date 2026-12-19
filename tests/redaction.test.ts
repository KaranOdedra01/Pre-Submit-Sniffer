import { describe, expect, it } from "vitest";
import {
  createSyntheticFieldId,
  isDefaultPortOrigin,
  isNormalizedPageOrigin,
  isSyntheticFieldId,
  toOriginMatchPattern,
  toPageOrigin,
} from "../extension/src/security/redaction.js";

describe("WS1 URL redaction and synthetic field identifiers", () => {
  it("extracts canonical HTTP/HTTPS pageOrigin and strips paths, queries, fragments, and credentials", () => {
    expect(
      toPageOrigin(
        "https://User:SecretPass@Example.COM:8443/account/login?email=a@b.com&token=xyz#access_token=123",
      ),
    ).toBe("https://example.com:8443");
    expect(toPageOrigin("http://localhost:5173/forms/checkout?step=2")).toBe(
      "http://localhost:5173",
    );
  });

  it("rejects non-HTTP(S) schemes, opaque origins, whitespace, and malformed URLs", () => {
    expect(toPageOrigin("chrome://extensions")).toBeNull();
    expect(toPageOrigin("chrome-extension://abcdef/popup.html")).toBeNull();
    expect(toPageOrigin("about:blank")).toBeNull();
    expect(toPageOrigin("data:text/html,<input>")).toBeNull();
    expect(toPageOrigin("file:///D:/test.html")).toBeNull();
    expect(toPageOrigin("javascript:alert(1)")).toBeNull();
    expect(toPageOrigin(" https://example.com")).toBeNull();
    expect(toPageOrigin("")).toBeNull();
    expect(toPageOrigin("not-a-url")).toBeNull();
  });

  it("validates strictly normalized origins and refuses trailing slashes, paths, queries, or credentials", () => {
    expect(isNormalizedPageOrigin("https://example.com")).toBe(true);
    expect(isNormalizedPageOrigin("http://127.0.0.1:8080")).toBe(true);

    expect(isNormalizedPageOrigin("https://example.com/")).toBe(false);
    expect(isNormalizedPageOrigin("https://example.com/path")).toBe(false);
    expect(isNormalizedPageOrigin("https://example.com?q=1")).toBe(false);
    expect(isNormalizedPageOrigin("https://example.com#frag")).toBe(false);
    expect(isNormalizedPageOrigin("https://user:pass@example.com")).toBe(false);
    expect(isNormalizedPageOrigin("https://Example.COM")).toBe(false);
    expect(isNormalizedPageOrigin("chrome://settings")).toBe(false);
    expect(isNormalizedPageOrigin("null")).toBe(false);
  });

  it("builds per-origin match patterns only for default-port normalized HTTP/HTTPS origins", () => {
    expect(isDefaultPortOrigin("https://example.com")).toBe(true);
    expect(isDefaultPortOrigin("http://localhost:3000")).toBe(false);
    expect(isDefaultPortOrigin("https://app.example:8443")).toBe(false);

    expect(toOriginMatchPattern("https://example.com")).toBe(
      "https://example.com/*",
    );
    expect(toOriginMatchPattern("http://localhost:3000")).toBeNull();
    expect(toOriginMatchPattern("https://app.example:8443")).toBeNull();
    expect(toOriginMatchPattern("https://example.com/login")).toBeNull();
    expect(toOriginMatchPattern("chrome://settings")).toBeNull();
  });

  it("validates and generates synthetic field IDs while rejecting raw HTML identifiers", () => {
    expect(createSyntheticFieldId(1)).toBe("f_1");
    expect(createSyntheticFieldId(42)).toBe("f_42");
    expect(isSyntheticFieldId("f_1")).toBe(true);
    expect(isSyntheticFieldId("f_999")).toBe(true);

    expect(isSyntheticFieldId("f_0")).toBe(false);
    expect(isSyntheticFieldId("email")).toBe(false);
    expect(isSyntheticFieldId("user_password")).toBe(false);
    expect(isSyntheticFieldId("card-number")).toBe(false);
    expect(isSyntheticFieldId("")).toBe(false);
    expect(() => createSyntheticFieldId(0)).toThrow(RangeError);
    expect(() => createSyntheticFieldId(1.5)).toThrow(RangeError);
  });
});
