export type Language = "en" | "hi" | "gu";
export function languageOf(value: unknown): Language {
  return value === "hi" || value === "gu" ? value : "en";
}
export function translate(
  messages: Record<string, Record<"hi" | "gu", string>>,
  language: Language,
  value: string,
) {
  if (language === "en") return value;
  const key = value.trim();
  if (!Object.hasOwn(messages, key)) return value;
  return value.replace(key, () => messages[key]?.[language] ?? key);
}
