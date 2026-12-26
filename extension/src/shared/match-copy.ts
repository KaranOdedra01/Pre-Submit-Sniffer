import type { ContentNetworkAttempt } from "./types";
export function headline(e: Pick<ContentNetworkAttempt, "evidence">) {
  if ((e.evidence?.categories?.length ?? 0) > 1)
    return "Page reported matches in several field categories";
  switch (e.evidence?.category) {
    case "email":
      return "Page reported an email field match";
    case "phone":
      return "Page reported a phone number field match";
    case "card":
      return "Page reported a possible card number match";
    default:
      return "No match in the data we could check";
  }
}
export function outcome(e: Pick<ContentNetworkAttempt, "evidence">) {
  switch (e.evidence?.action) {
    case "cancelled":
      return "Reported stopped";
    case "allowed":
      return "Reported allowed";
    case "observed":
      return "Attempt seen";
    default:
      return "Not verified";
  }
}
export function explanation(e: Pick<ContentNetworkAttempt, "evidence">) {
  switch (e.evidence?.action) {
    case "cancelled":
      return "The page says this request was stopped. The site could try again.";
    case "allowed":
      return "The page reports that a choice or rule let this request continue. Delivery is unverified.";
    case "observed":
      return "We saw the request. We cannot tell if it arrived.";
    default:
      return "We could not fully check this request. We do not know if it arrived.";
  }
}
