import { MONITORING_STORAGE_KEY } from "../storage/monitoring-store";
import { isPersistedMonitoringState } from "../shared/validation";

export function badgeText(value: unknown, now = Date.now()): string {
  if (!isPersistedMonitoringState(value)) return "";
  const n = value.networkEvents.filter(
    (e) =>
      e.evidence &&
      e.evidence.category !== "none" &&
      e.timestamp >= now - value.retentionMs,
  ).length;
  return n ? String(n) : "";
}

// One global count. The badge never contains an origin or field category.
export function registerBadge(
  action: typeof chrome.action,
  local: chrome.storage.SessionStorageArea,
) {
  let revision = 0;
  function paint(value: unknown) {
    const text = badgeText(value);
    void Promise.all([
      action.setBadgeText({ text }),
      action.setTitle({
        title: text
          ? "Pre-Submit Sniffer - Saved matches across all sites: " + text
          : "Pre-Submit Sniffer",
      }),
    ]).catch(() => undefined);
  }
  void action
    .setBadgeBackgroundColor({ color: "#5738BC" })
    .catch(() => undefined);
  local.onChanged.addListener((changes) => {
    const change = changes[MONITORING_STORAGE_KEY];
    if (change) {
      revision++;
      paint(change.newValue);
    }
  });
  void local
    .get(MONITORING_STORAGE_KEY)
    .then((items) => {
      if (!revision) paint(items[MONITORING_STORAGE_KEY]);
    })
    .catch(() => undefined);
}
