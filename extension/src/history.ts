import { MONITORING_STORAGE_KEY } from "./storage/monitoring-store";
import { t } from "./i18n";
import { useEffect, useState } from "react";
import { isPersistedMonitoringState } from "./shared/validation";
import type { NetworkEvent, PersistedMonitoringState } from "./shared/types";

export function useHistory() {
  const [history, setHistory] = useState<PersistedMonitoringState>();
  const [error, setError] = useState(false);
  useEffect(() => {
    if (typeof chrome === "undefined" || !("storage" in chrome) || !("session" in chrome.storage)) return;
    let current = true;
    let busy = false;
    let queued = false;
    let refresh: ReturnType<typeof setTimeout> | undefined;
    const read = () => {
      if (!current) return;
      if (busy) {
        queued = true;
        return;
      }
      busy = true;
      void chrome.runtime
        .sendMessage<unknown, unknown>({ type: "PSS_HISTORY" })
        .then(
          (value) => {
            if (!current) return;
            if (isPersistedMonitoringState(value)) {
              setHistory(value);
              setError(false);
            } else setError(true);
          },
          () => {
            if (current) setError(true);
          },
        )
        .finally(() => {
          busy = false;
          if (queued) {
            queued = false;
            read();
          }
        });
    };
    function changed(items: Record<string, chrome.storage.StorageChange>) {
      // Use a fixed window, not a trailing debounce. A busy page must still
      // update the dashboard even when storage changes never stop.
      if (!Object.hasOwn(items, MONITORING_STORAGE_KEY) || refresh !== undefined) return;
      refresh = setTimeout(() => {
        refresh = undefined;
        read();
      }, 100);
    }
    read();
    const timer = setInterval(read, 30000);
    chrome.storage.session.onChanged.addListener(changed);
    return () => {
      current = false;
      clearTimeout(refresh);
      clearInterval(timer);
      chrome.storage.session.onChanged.removeListener(changed);
    };
  }, []);
  return { history, error };
}

export function hasMatch(e: NetworkEvent) {
  return !!e.evidence && e.evidence.category !== "none";
}
export function category(e: NetworkEvent) {
  if (e.evidence?.categories?.length)
    return e.evidence.categories.map((c) =>
      t(c === "card" ? "Possible card number" : c === "phone" ? "Phone number" : "Email"),
    ).join(", ");
  switch (e.evidence?.category) {
    case "email":
      return t("Email");
    case "phone":
      return t("Phone number");
    case "card":
      return t("Possible card number");
    default:
      return t("No match found");
  }
}
import * as copy from "./shared/match-copy";
export function headline(e: NetworkEvent) {
  return t(copy.headline(e));
}
export function outcome(e: NetworkEvent) {
  return t(copy.outcome(e));
}
export function explanation(e: NetworkEvent) {
  return t(copy.explanation(e));
}

export function inspectionNote(e: NetworkEvent) {
  switch (e.inspectionStatus) {
    case "uninspected_locked":
      return t("The body was locked or already used. Its contents are unknown.");
    case "uninspected_stream":
      return t("The monitor left the stream unread to preserve the request.");
    case "uninspected_binary":
      return t("Binary contents were not checked for field matches.");
    case "uninspected_error":
      return t("The monitor could not safely inspect this body.");
    case "uninspected_opaque":
      return t("Inspection was incomplete. The format may be unsupported or the body may exceed inspection limits.");
    case "inspected_metadata":
      if (e.payloadType === "none") return hasMatch(e)
        ? t("The page reported a match in the URL query. No request body was reported.")
        : t("No request body was reported. Supported URL query values can still be checked.");
      if (hasMatch(e)) return t("The page reported a whole value match after trimming whitespace or normalizing number formatting.");
      return e.evidence?.action === "observed"
        ? t("No whole value matched a recent eligible edit. Encoded or transformed data can be missed.")
        : t("Body metadata alone cannot establish a field match.");
  }
}
export function address(origin: string | null) {
  return origin ? new URL(origin).host : t("Unknown address");
}
export function destinationNote(e: NetworkEvent) {
  if (!e.destinationOrigin) return t("We could not find the address.");
  if (e.pageOrigin === e.destinationOrigin)
    return t("The request was for the same site address.");
  const local = (s: string) =>
    ["localhost", "127.0.0.1", "[::1]"].includes(new URL(s).hostname);
  if (local(e.pageOrigin) && local(e.destinationOrigin))
    return t("Both addresses are on this computer.");
  return t(
    "The address is different. It may still belong to the same company.",
  );
}
export function fieldAction(e: import("./shared/types").FieldEvent) {
  const name = {
    email: t("Email field"),
    tel: t("Phone field"),
    password: t("Password field"),
    card_like: t("Card field"),
    text_or_other: t("Form field"),
    unknown: t("Form field"),
  }[e.sensitivityHint];
  if (e.eventType === "script_read")
    return t("Script read reported for the ") + name.toLowerCase();
  if (e.eventType === "submit") return t("The form started to submit");
  if (e.eventType === "blur") return t("You left the ") + name.toLowerCase();
  return (
    name +
    " " +
    { focus: t("selected"), change: t("changed"), input: t("edited") }[
      e.eventType
    ]
  );
}
export function summaryText(fields: number, requests: number) {
  if (!requests)
    return fields
      ? t("You used a form. We did not see a request during this time.")
      : t(
          "Open the extension on a website and turn on monitoring. Then try a form.",
        );
  return t(
    "We found no match with a recent email, phone number or card number. Some requests cannot be checked.",
  );
}
