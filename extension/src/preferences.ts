import { useEffect, useState } from "react";

type Preference = "dark" | "large" | "advanced" | "guided" | "muteAlerts";
export function useOption(name: Preference) {
  const key = "ui-" + name;
  const defaultOn = name === "dark";
  const [enabled, setEnabled] = useState(defaultOn);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (typeof chrome === "undefined" || !("storage" in chrome)) return;
    let active = true;
    let changed = false;
    function update(items: Record<string, chrome.storage.StorageChange>) {
      if (items[key]) {
        changed = true;
        setEnabled((items[key].newValue ?? defaultOn) === true);
      }
    }
    chrome.storage.local.onChanged.addListener(update);
    void chrome.storage.local.get(key).then(
      (items) => {
        if (active) {
          if (!changed) setEnabled((items[key] ?? defaultOn) === true);
          setReady(true);
        }
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
      chrome.storage.local.onChanged.removeListener(update);
    };
  }, [key, defaultOn]);
  function save(value: boolean) {
    setEnabled(value);
    if (!ready) return;
    void chrome.storage.local.set({ [key]: value }).then(
      () => {
        setFailed(false);
      },
      () => {
        setFailed(true);
      },
    );
  }
  return { enabled, ready, failed, save };
}
