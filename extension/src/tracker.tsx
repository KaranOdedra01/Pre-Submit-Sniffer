import { identifyTracker, purposes } from "./shared/trackers";
import { t } from "./i18n";
import { trackerCounts } from "./export-data";
import type { NetworkEvent } from "./shared/types";

export function TrackerLabel({
  origin,
  explain = false,
}: {
  origin: string | null;
  explain?: boolean;
}) {
  const service = identifyTracker(origin);
  if (!service) return null;
  return (
    <span className="tracker-info">
      <span className="tracker-tag">
        {service.name} &middot; {t(service.category)}
      </span>
      {explain && (
        <span className="block mt-1">
          {t(purposes[service.category])}{" "}
          {t("The address alone cannot tell us what happened.")}
        </span>
      )}
    </span>
  );
}

export function TrackerSummary({ calls }: { calls: readonly NetworkEvent[] }) {
  const providers = trackerCounts(calls);
  return (
    <div className="tracker-summary">
      <h3>{t("Known tracker addresses")}</h3>
      {providers.length === 0 ? (
        <p>
          {t(
            "No saved destination matched our list. Some trackers may be missing.",
          )}
        </p>
      ) : (
        <>
          {providers.map(({ name, ...stats }) => (
            <div className="tracker-service" key={name}>
              <div>
                <b>{name}</b>{" "}
                <span className="tracker-tag">{t(stats.category)}</span>
                <p>{t(purposes[stats.category])}</p>
              </div>
              <div className="tracker-stats">
                <span>{t("Request attempts")}</span>
                <b>{stats.attempts}</b>
                <span>{t("Before-submit matches")}</span>
                <b>{stats.matches}</b>
              </div>
            </div>
          ))}
          <p>
            {t(
              "These names come from a local list. A listed address does not prove tracking or delivery.",
            )}
          </p>
        </>
      )}
    </div>
  );
}
