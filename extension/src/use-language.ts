import { useEffect, useState } from "react";
import { language, setLanguage } from "./i18n";
export function useLanguage() {
  const [, refresh] = useState(language);
  useEffect(() => {
    if (typeof chrome === "undefined" || !("storage" in chrome)) return;
    const storage = chrome.storage.local;
    let ignore = false;
    function apply(value: unknown) {
      setLanguage(value);
      refresh(language());
    }
    function changed(items: Record<string, chrome.storage.StorageChange>) {
      if (items["ui-language"]) {
        ignore = true;
        apply(items["ui-language"].newValue);
      }
    }
    storage.onChanged.addListener(changed);
    void storage.get("ui-language").then(
      (items) => {
        if (!ignore) apply(items["ui-language"]);
      },
      () => {
        if (!ignore) apply("en");
      },
    );
    return () => {
      ignore = true;
      storage.onChanged.removeListener(changed);
    };
  }, []);
}
