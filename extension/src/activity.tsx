import { TrackerLabel } from "./tracker";
import { Investigation } from "./investigation";
import { t, locale } from "./i18n";
import { RiskIndicator } from "./risk";
import type { NetworkEvent, FieldEvent } from "./shared/types";
import {
  address,
  category,
  headline,
  hasMatch,
  fieldAction,
  outcome,
  explanation,
  destinationNote,
  summaryText,
} from "./history";
const shapes = {
  moon: "M21 13a9 9 0 1 1-10-10 8 8 0 0 0 10 10Z",
  sun: "M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1",
  play: "M6 3v18l14-9z",
  shield: "M12 2 21 6v6q-1 6-9 10-8-4-9-10V6Z M8 12l3 3 5-6",
  lock: "M6 10h12a1 1 0 0 1 1 1v9H5v-9a1 1 0 0 1 1-1M8 10V7a4 4 0 0 1 8 0v3M12 14v2",
  globe:
    "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M2 12h20M12 2c-6 5-6 15 0 20 6-5 6-15 0-20",
  arrow: "M3 12h17m-6-6 6 6-6 6",
  window: "M3 4h18v16H3z M3 9h18M7 6.5h.2m3 0h.2",
  send: "M3 10 21 3l-7 18-3-8-8-3ZM11 13 21 3",
  edit: "M4 16 17 3l4 4L8 20l-5 1zM14 6l4 4",
  match: "M9 15l6-6M7 11l-2 2a4 4 0 0 0 6 6l2-2M11 7l2-2a4 4 0 0 1 6 6l-2 2",
  stop: "M8 2h8l6 6v8l-6 6H8l-6-6V8zM8 12h8",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0M15 15l6 6",
  export: "M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5",
  down: "M6 9l6 6 6-6",
  mail: "M3 5h18v14H3zM3 6l9 7 9-7",
  list: "M4 6h1m4 0h11M4 12h1m4 0h11M4 18h1m4 0h11",
};
export function Icon({
  name,
  size = 19,
}: {
  name: keyof typeof shapes;
  size?: number;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={shapes[name]} />
    </svg>
  );
}
export function ProjectCredit() {
  return <footer className="project-credit">{t("Created and managed by Karan Odedra and Vishal Nakum")}</footer>;
}

export function Brand() {
  return (
    <div className="brand">
      <img width="36" height="36" alt="" src="/icons/icon-48.png" />
      Pre-Submit Sniffer
    </div>
  );
}
function Place({ url, label }: { url: string | null; label: string }) {
  return (
    <div className="place">
      <span className="tile">
        <Icon name={label === "From" ? "window" : "globe"} size={23} />
      </span>
      <div>
        <small>{t(label)}</small>
        <b>{address(url)}</b>
      </div>
    </div>
  );
}
export function Route({
  from,
  to,
  stopped,
}: {
  from: string;
  to: string | null;
  stopped: boolean;
}) {
  return (
    <div className={stopped ? "route halted" : "route"}>
      <Place label="From" url={from} />
      <span className="connector">
        <Icon name={stopped ? "stop" : "arrow"} size={24} />
      </span>
      <Place label="Tried to send to" url={to} />
    </div>
  );
}
export function Highlight({
  fields,
  calls,
}: {
  fields: number;
  calls: NetworkEvent[];
}) {
  const latest = calls
    .filter(hasMatch)
    .sort((a, b) => b.timestamp - a.timestamp)[0];
  return (
    <section className="highlight">
      <div>
        <div className="eyebrow">
          <Icon name={latest ? "match" : "search"} />
          {latest ? t("Latest match \u00b7 Before submit") : t("Quick summary")}
        </div>
        <h2>
          {latest
            ? headline(latest)
            : fields || calls.length
            ? t("No match in the data we could check")
              : t("No activity yet")}
        </h2>
        <p>
          {latest ? explanation(latest) : summaryText(fields, calls.length)}
        </p>
      </div>
      {latest ? (
        <div>
          <Route
            key={latest.eventId}
            from={latest.pageOrigin}
            to={latest.destinationOrigin}
            stopped={latest.evidence?.action === "cancelled"}
          />
          <p className="caption">
            {new Date(latest.timestamp).toLocaleString(locale())} &middot;{" "}
            {destinationNote(latest)}
          </p>
        </div>
      ) : (
        <div className="guide">
          <Icon name="search" size={30} />
          <div>
            <b>{t("What is a match?")}</b>
            <p>
              {t(
                "A site tries to send an email, phone number or card number you entered in the last 15 seconds. We hide the number or email.",
              )}
            </p>
          </div>
        </div>
      )}
    </section>
  );
}
export function ActivityRow({
  event: e,
  edits,
  advanced = false,
}: {
  event: FieldEvent | NetworkEvent;
  edits?: ReadonlyMap<string, FieldEvent>;
  advanced?: boolean;
}) {
  const net = "requestApi" in e ? e : null;
  const read = "eventType" in e && e.eventType === "script_read";
  const matched = net && hasMatch(net);
  const date = new Date(e.timestamp);
  const title =
    "fieldType" in e
      ? fieldAction(e)
      : matched
        ? category(e) + t(" matched")
        : t("Site tried to connect");
  const stop = net?.evidence?.action === "cancelled";
  return (
    <details className="activity-row">
      <summary>
        <span
          className={
            "tile " +
            (read
              ? "read-icon"
              : stop
                ? "stop"
                : matched
                  ? "matched"
                  : net
                    ? "request"
                    : "field")
          }
        >
          <Icon
            name={
              read
                ? "search"
                : stop
                  ? "stop"
                  : matched
                    ? "match"
                    : net
                      ? "send"
                      : "edit"
            }
          />
        </span>
        <span className="row-text">
          <b>{title}</b>
          {net && <TrackerLabel origin={net.destinationOrigin} />}
          {net && <RiskIndicator event={net} compact />}
          {net?.browserObservation && <span className="browser-source">{t("Chrome metadata")}</span>}
          {advanced && net && (
            <span className="protocol">
              {net.requestApi} &middot; {net.method} &middot;{" "}
              {net.payloadType.replaceAll("_", " ")}
            </span>
          )}
          <span>
            {address(e.pageOrigin)}
            {net && <> &rarr; {address(net.destinationOrigin)}</>}
          </span>
        </span>
        <span className="row-meta">
          {net && (
            <strong
              className={
                stop
                  ? "stop"
                  : net.evidence?.action === "unverified"
                    ? "unknown"
                    : matched
                      ? "matched"
                      : "request"
              }
            >
              {outcome(net)}
            </strong>
          )}
          <time title={date.toLocaleString(locale())}>
            {date.toDateString() !== new Date().toDateString() &&
              date.toLocaleDateString(locale()) + " "}
            {date.toLocaleTimeString(locale())}
          </time>
        </span>
        <Icon name="down" size={16} />
      </summary>
      <div className="why">
        {net ? (
          <>
            <TrackerLabel origin={net.destinationOrigin} explain />
            <RiskIndicator event={net} />
            <p className="request-route">
              <b>{t("From")}</b> {net.pageOrigin}
              <br />
              <b>{t("Tried to send to")}</b>{" "}
              {net.destinationOrigin ?? t("Unknown address")}
              <br />
              {destinationNote(net)}
            </p>
            <Investigation event={net} edits={edits} advanced={advanced} />
            <p>
              {t("Websites can change these reports. We may miss early requests.")}{" "}
              {net.coverageFlags?.includes("wrapper_tampered") &&
                t("A page tool changed. Some checks may have stopped.")}
            </p>
            {advanced && (
              <dl className="diagnostics">
                {Object.entries({
                  "Request type": net.requestApi + " " + net.method,
                  "Data format": net.payloadType.replaceAll("_", " "),
                  Check: net.inspectionStatus.replaceAll("_", " "),
                  Source: net.browserObservation ? t("Page report with matching Chrome metadata")
                    : t("Page report, not verified by Chrome"),
                  "Tab / frame":
                    String(net.tabId) + " / " + String(net.frameId),
                  Limits:
                    net.coverageFlags
                      ?.map((f) => f.replaceAll("_", " "))
                      .join(", ") || t("None recorded"),
                }).map(([key, value]) => (
                  <div key={key}>
                    <dt>{t(key)}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
            )}
          </>
        ) : read ? (
          <>
            <p>
              <b>{t("On this website")}</b> {e.pageOrigin}
            </p>
            <p>
              {t(
                "The page reported a script reading this field after an edit. We did not save the value. This does not tell us if the site sent it anywhere.",
              )}
            </p>
            <p>
              {t(
                "We cannot identify the exact script. Pages can hide or imitate reads. We only check supported inputs for up to 15 seconds after an edit.",
              )}
            </p>
          </>
        ) : (
          <p>
            {e.pageOrigin}{" "}
            {t(
              "· A form action alone does not show that the site sent any data. We do not save what you type.",
            )}
          </p>
        )}
      </div>
    </details>
  );
}
