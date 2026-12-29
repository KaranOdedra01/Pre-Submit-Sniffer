const IGNORED_AUTOCOMPLETE_PREFIXES: ReadonlySet<string> = new Set([
  "shipping",
  "billing",
]);

export const TEL_AUTOCOMPLETE_TOKENS: ReadonlySet<string> = new Set([
  "tel",
  "tel-national",
  "tel-country-code",
  "tel-area-code",
  "tel-local",
  "tel-extension",
]);

/**
 * Extracts the trailing autocomplete field token while ignoring section-* and
 * shipping/billing prefixes, matching isolated-world field classification.
 */
export function parseAutocompleteToken(element: Element): string | undefined {
  const rawAutocomplete = element.getAttribute("autocomplete");
  if (rawAutocomplete === null) {
    return undefined;
  }

  const tokens = rawAutocomplete.trim().toLowerCase().split(/\s+/);
  // The optional trailing passkey hint follows the field's actual purpose.
  if (tokens.at(-1) === "webauthn") tokens.pop();
  let candidateToken: string | undefined;

  for (const token of tokens) {
    if (
      token.length === 0 ||
      IGNORED_AUTOCOMPLETE_PREFIXES.has(token) ||
      token.startsWith("section-")
    ) {
      continue;
    }
    candidateToken = token;
  }

  return candidateToken;
}

// Both worlds classify the control independently. Only MAIN reads its value.
export function credentialField(field: Element) {
  return field.getAttribute("type")?.toLowerCase() === "password" ||
    /(?:^|\s)(?:current-password|new-password|one-time-code)(?:\s|$)/i.test(field.getAttribute("autocomplete") ?? "");
}

export function matchingType(field: HTMLInputElement) {
  if (credentialField(field)) return null;
  if (!["email", "tel", "text", "number"].includes(field.type)) return null;
  const token = parseAutocompleteToken(field);
  if (token === "cc-number") return token;
  if (field.type === "email" || field.type === "tel") return field.type;
  if (field.type === "text") {
    if (token === "email") return "email";
    if (token !== undefined && TEL_AUTOCOMPLETE_TOKENS.has(token)) return "tel";
  }
  return null;
}
