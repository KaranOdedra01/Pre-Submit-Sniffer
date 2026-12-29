import { isMode, isRule, policyKey, rulePrefix } from "./policy";
import { isNormalizedNetworkDestinationOrigin } from "../security/redaction";
import { languageOf } from "./language";

type Local = Pick<chrome.storage.SessionStorageArea, "get" | "getKeys">;
export function isPolicyKey(key: string) {
  return key.startsWith("protection:") || key.startsWith("fetch-rule:");
}

export async function policyKeys(area: Local) {
  const keys =
    typeof area.getKeys === "function"
      ? await area.getKeys()
      : Object.keys(await area.get());
  return keys.filter(isPolicyKey);
}

export async function sitePreferences(
  area: Local,
  origin: string,
): Promise<Record<string, unknown>> {
  const prefs = [
    policyKey(origin),
    "ui-language",
    "ui-dark",
    "ui-large",
    "ui-muteAlerts",
  ];
  const prefix = rulePrefix(origin);
  let raw: Record<string, unknown>;
  if (typeof area.getKeys !== "function") {
    raw = await area.get();
  } else {
    const rules = (await area.getKeys()).filter((k) => k.startsWith(prefix));
    raw = await area.get([...prefs, ...rules]);
  }
  return Object.fromEntries(Object.entries(raw).filter(([k, v]) => {
    if (k.startsWith(prefix))
      return isNormalizedNetworkDestinationOrigin(k.slice(prefix.length)) && isRule(v);
    if (k === policyKey(origin)) return isMode(v);
    if (k === "ui-language") return languageOf(v) === v;
    return prefs.includes(k) && typeof v === "boolean";
  }));
}

// A newer change must win if a slow initial read resolves after it.
export function watchSetting(
  key: string,
  apply: (value: unknown) => void,
  failed: () => void,
) {
  if (!("storage" in chrome) || !("session" in chrome.storage)) return () => undefined;
  const area = chrome.storage.session;
  let ignore = false;
  function change(items: Record<string, chrome.storage.StorageChange>) {
    if (!Object.hasOwn(items, key)) return;
    ignore = true;
    apply(items[key]?.newValue);
  }
  area.onChanged.addListener(change);
  void area.get(key).then(
    (items) => {
      if (!ignore) apply(items[key]);
    },
    () => {
      if (!ignore) failed();
    },
  );
  return () => {
    ignore = true;
    area.onChanged.removeListener(change);
  };
}
