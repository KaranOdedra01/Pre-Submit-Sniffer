import messages from "./messages.json";
import common from "./shared/alert-messages.json";
import { languageOf, translate, type Language } from "./shared/language";

const catalog = { ...messages, ...common };
let active: Language = "en";
export function language() {
  return active;
}
export function setLanguage(value: unknown) {
  active = languageOf(value);
  document.documentElement.lang = active;
}
export function t(value: string) {
  return translate(catalog, active, value);
}
export function locale() {
  return active === "en" ? undefined : active + "-IN";
}
