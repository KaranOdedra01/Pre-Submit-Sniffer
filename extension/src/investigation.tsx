import { locale, t } from "./i18n";
import { explanation, inspectionNote } from "./history";
import type { FieldEvent, MatchSource, NetworkEvent } from "./shared/types";
import { resolveEdits, type Link } from "./edit-links";

const labels = { email: "Email", phone: "Phone number", card: "Possible card number" } as const;

function locationLabel(source: MatchSource, event: NetworkEvent) {
  const location = source.startsWith("query") ? t("URL query")
    : source.startsWith("message") ? t("WebSocket message")
    : event.payloadType === "json_like" ? t("JSON body")
    : event.payloadType === "form_data" ? t("Form data")
    : event.payloadType === "url_search_params" ? t("URL-encoded body")
    : t("Request body");
  return source.endsWith("_base64") ? location + " (Base64)" : location;
}

function confidence(event: NetworkEvent, links: Link[]) {
  if (!event.evidence || event.evidence.action === "unverified" ||
      event.inspectionStatus !== "inspected_metadata" || !event.destinationOrigin ||
      event.frameId < 0 || event.coverageFlags?.some(flag => flag !== "late_injection"))
    return t("Limited evidence. Gaps in coverage make this report uncertain.");
  if (!links.length)
    return t("No field match was reported. Other data paths may be invisible.");
  if (links.some(link => !link.edit))
    return t("Field attribution is uncertain. At least one match lacks a unique saved edit.");
  return t("Recent edits support each reported category. Only the page compared field values.");
}

const formats = new Map<string | undefined, Intl.DateTimeFormat>();
function EventTime({ timestamp }: { timestamp: number }) {
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return null;
  const language = locale();
  let format = formats.get(language);
  if (!format) {
    format = new Intl.DateTimeFormat(language, {
      year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
      second: "2-digit", fractionalSecondDigits: 3,
    });
    formats.set(language, format);
  }
  return <time dateTime={date.toISOString()}>{format.format(date)}</time>;
}

export function Investigation({ event, edits, advanced }: {
  event: NetworkEvent;
  edits: ReadonlyMap<string, FieldEvent> | undefined;
  advanced: boolean;
}) {
  const links = resolveEdits(event, edits);
  const linked = links.filter((link): link is Link & { edit: FieldEvent } => Boolean(link.edit))
    .sort((a, b) => a.edit.timestamp - b.edit.timestamp || a.edit.sequence - b.edit.sequence);
  return (
    <div className="investigation">
      <h4>{t("Event timeline")}</h4>
      <ol className="evidence-steps">
        {linked.map(({ kind, edit }) => (
          <li key={kind}>
            <EventTime timestamp={edit.timestamp} />
            <b>{t("Extension recorded an edit")} · {t(labels[kind])}{advanced && " · " + edit.fieldId}</b>
            <p>{t("One recent edit fits this page report.")}</p>
          </li>
        ))}
        <li>
          <EventTime timestamp={event.timestamp} />
          <b>{t("Request report recorded")} · {event.requestApi} · {event.method}</b>
          <p>{explanation(event)}</p>
        </li>
      </ol>
      {links.filter(link => !link.edit).map(({ kind, edit }) => (
        <p key={kind}><b>{t(labels[kind])}</b> · {edit === null
          ? t("Several recent fields fit this category.")
          : t("The related edit is unavailable.")}</p>
      ))}
      <h4>{t("Evidence and confidence")}</h4>
      <dl className="evidence-sources">
        <div><dt>{t("Field attribution")}</dt><dd>{confidence(event, links)}</dd></div>
        <div><dt>{t("Page report")}</dt><dd>{inspectionNote(event)}</dd></div>
        {links.length > 0 && <div>
          <dt>{t("Page-reported match locations")}</dt>
          <dd>{event.evidence?.sources
            ? links.map(({ kind }, index) => (
              <p key={kind}><b>{t(labels[kind])}</b> · {event.evidence?.sources?.[index]
                ?.map(source => locationLabel(source, event)).join(", ")}</p>
            ))
            : t("This report did not record match locations.")}</dd>
        </div>}
        <div><dt>{t("Browser evidence")}</dt><dd>{event.browserObservation
          ? <>
              {t("Chrome observed matching request metadata. The page reported the field match. Delivery is unknown.")}
              {advanced && <> {t("The document, frame, origins, method and request type aligned within 750 ms. Browser observation did not inspect the body.")}</>}
            </>
          : event.evidence?.action === "cancelled"
            ? t("A page-reported stop has no independent browser confirmation.")
            : t("No matching Chrome metadata is saved. The request may still have proceeded.")}</dd></div>
        <div><dt>{t("Submit timing")}</dt><dd>{event.evidence?.timing === "before"
          ? t("The page reported a match before an observed submit. User intent is unknown.")
          : event.evidence?.timing === "submit_seen"
            ? t("A submit was seen earlier on this page. It may belong to another form.")
            : t("We do not know if a form was submitted first.")}</dd></div>
      </dl>
    </div>
  );
}
