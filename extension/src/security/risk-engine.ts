import type { NetworkEvent } from "../shared/types";

export const priorities = {
  first: "Review first",
  review: "Review",
  limited: "Limited checks",
  none: "No match seen",
} as const;
export type Priority = keyof typeof priorities;

export function privacyRisk(
  e: NetworkEvent,
  t: (value: string) => string = (value) => value,
): {
  level: Priority;
  reason: string;
} {
  const evidence = e.evidence;
  const matched =
    evidence && evidence.category !== "none" && evidence.timing === "before";
  if (
    !evidence ||
    evidence.action === "unverified" ||
    !e.destinationOrigin ||
    e.inspectionStatus !== "inspected_metadata" ||
    e.coverageFlags?.some(
      (flag) =>
        flag === "wrapper_tampered" || flag === "destination_unverified",
    )
  ) {
    const why =
      !e.destinationOrigin ||
      e.coverageFlags?.includes("destination_unverified")
        ? t("We could not confirm the address.")
        : e.coverageFlags?.includes("wrapper_tampered")
          ? t("The page changed how requests are checked.")
          : e.inspectionStatus !== "inspected_metadata"
            ? t("We could not read the request data.")
            : t("We could not fully check this request.");
    return {
      level: "limited",
      reason: (matched ? t("A match was reported before submit. ") : "") + why,
    };
  }
  if (!matched)
    return {
      level: "none",
      reason: t(
        "We found no match before submit in the data we could check. Other activity may be missed.",
      ),
    };
  const other = e.pageOrigin !== e.destinationOrigin;
  const card = evidence.category === "card";
  const what = card
    ? t("A possible card number")
    : evidence.category === "phone"
      ? t("A phone number")
      : t("An email");
  return {
    level: card || other ? "first" : "review",
    reason:
      what +
      t(" matched before we saw a form submit. ") +
      (other
        ? t(
            "The request used a different address. It may belong to the same company.",
          )
        : t("The request used the same address.")),
  };
}
