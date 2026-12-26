import { t } from "./i18n";
import type { NetworkEvent } from "./shared/types";
import { priorities, privacyRisk, type Priority } from "./security/risk-engine";

function Label({ level }: { level: Priority }) {
  return (
    <span className={"priority-label priority-" + level}>
      <i aria-hidden="true" />
      {t(priorities[level])}
    </span>
  );
}
export function RiskIndicator({
  event,
  compact = false,
}: {
  event: NetworkEvent;
  compact?: boolean;
}) {
  const risk = privacyRisk(event, t);
  return (
    <span className="risk-note">
      <Label level={risk.level} />
      {!compact && <span>{risk.reason}</span>}
    </span>
  );
}
const guide: Record<Priority, string> = {
  first: "Early match with a possible card number or a different address",
  review: "Early email or phone match at the same address",
  limited: "Some details could not be checked",
  none: "No early match found in checked data",
};
export function RiskOverview({
  calls,
  selected,
  onSelect,
}: {
  calls: readonly NetworkEvent[];
  selected?: string;
  onSelect?: (name: string) => void;
}) {
  if (!calls.length) return null;
  const counts = { first: 0, review: 0, limited: 0, none: 0 };
  for (const call of calls) counts[privacyRisk(call).level]++;
  return (
    <section className="paper risk-overview">
      <h2>{t("Privacy risk indicators")}</h2>
      <p>
        {onSelect ? t("Choose a group to see its requests. ") : ""}
        {t(
          "These labels help you decide what to check. They cannot tell you if a site is safe or if data arrived.",
        )}
      </p>
      <div className="risk-grid">
        {(Object.keys(priorities) as Priority[]).map((level) => {
          const name = priorities[level];
          const content = (
            <>
              <span className="flex items-center justify-between gap-1 flex-wrap">
                <Label level={level} />
                <strong>{counts[level]}</strong>
              </span>
              <span className="caption">{t(guide[level])}</span>
            </>
          );
          return onSelect ? (
            <button
              key={level}
              disabled={!counts[level] && selected !== name}
              aria-pressed={selected === name}
              onClick={() => {
                onSelect(selected === name ? "All" : name);
              }}
            >
              {content}
            </button>
          ) : (
            <div key={level}>{content}</div>
          );
        })}
      </div>
    </section>
  );
}
