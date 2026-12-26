import { locale, t } from "./i18n";
import type { compareRequests } from "./request-comparison";

export function ComparisonPanel({ data, matchedRoutesOnly = false }: {
  data: ReturnType<typeof compareRequests>;
  matchedRoutesOnly?: boolean;
}) {
  if (!data) return null;
  const { earlier, later, start, midpoint, end, destinations } = data;
  const metric = matchedRoutesOnly ? "beforeSubmitMatches" : "attempts";
  const ranked = matchedRoutesOnly
    ? destinations.filter(row => row.earlier.beforeSubmitMatches + row.later.beforeSubmitMatches > 0)
      .sort((a, b) => b.earlier.beforeSubmitMatches + b.later.beforeSubmitMatches -
        a.earlier.beforeSubmitMatches - a.later.beforeSubmitMatches)
    : destinations;
  const format = new Intl.DateTimeFormat(locale(), { dateStyle: "medium", timeStyle: "medium" });
  return (
    <section className="comparison">
      <h3>{t("Request comparison")}</h3>
      <p>{format.format(start)} – {format.format(end)}</p>
      <p>{t("Later half starts at")} {format.format(midpoint)}</p>
      <p>{t("Counts cover saved attempts only. A zero can reflect missing history or gaps in monitoring.")}</p>
      <table>
        <thead>
          <tr><th scope="col">{t("Saved evidence")}</th>
            <th scope="col">{t("Earlier half")}</th><th scope="col">{t("Later half")}</th></tr>
        </thead>
        <tbody>
          {([
            ["attempts", "Request attempts"],
            ["beforeSubmitMatches", "Before-submit matches"],
            ["browserMetadata", "Chrome metadata"],
            ["uninspected", "Uninspected bodies"],
          ] as const).map(([key, label]) => (
            <tr key={key}><th scope="row">{t(label)}</th>
              <td>{earlier[key]}</td><td>{later[key]}</td></tr>
          ))}
        </tbody>
        {ranked.length > 0 && <tbody>
          <tr><th colSpan={3} scope="rowgroup">{matchedRoutesOnly
            ? t("Top destinations by before-submit matches (up to 5)")
            : t("Top destinations by saved attempts (up to 5)")}</th></tr>
          {ranked.slice(0, 5).map(row => (
            <tr key={row.origin ?? "unknown"}>
              <th scope="row">{row.origin ?? t("Unknown destination")}</th>
              <td>{row.earlier[metric]}</td><td>{row.later[metric]}</td>
            </tr>
          ))}
        </tbody>}
      </table>
      <p>{t("Chrome metadata supports a request report. It cannot verify the body or delivery.")}</p>
    </section>
  );
}
