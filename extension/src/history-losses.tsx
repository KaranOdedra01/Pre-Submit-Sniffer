import { t } from "./i18n";
import type { PersistedMonitoringState } from "./shared/types";

export function HistoryLosses({ history }: { history: PersistedMonitoringState }) {
  const missed = history.droppedEventCount + history.droppedNetworkEventCount;
  const { capacityEvictions, legacyNetworkLoss } = history;
  if (!missed && !capacityEvictions && !legacyNetworkLoss) return null;
  return <span>
    {t("All sites")} · {t("Missed actions")} {missed}
    {!!capacityEvictions && <> · {t("Removed for space")} {capacityEvictions}</>}
    {!!legacyNetworkLoss && <> · {t("Older combined losses")} {legacyNetworkLoss}</>}
  </span>;
}
