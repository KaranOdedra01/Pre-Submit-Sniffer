import { toPageOrigin } from "../security/redaction.js";
import {
  MONITORING_MAX_FUTURE_SKEW_MS,
  type FieldEvent,
  type FieldLimitationCode,
} from "./types.js";
import { isContentFieldBatchMessage } from "./validation.js";

export type SenderNormalizationResult =
  | {
      readonly ok: true;
      readonly events: readonly FieldEvent[];
    }
  | {
      readonly ok: false;
      readonly reason:
        | "INVALID_PAYLOAD"
        | "INCOGNITO_DISABLED"
        | "MISSING_TAB_ID"
        | "RESTRICTED_ORIGIN";
      readonly message: string;
    };

export function resolveSenderOriginUrl(
  sender: chrome.runtime.MessageSender,
): string {
  if (typeof sender.origin === "string" && sender.origin.length > 0) {
    return sender.origin;
  }

  if (typeof sender.url === "string" && sender.url.length > 0) {
    return sender.url;
  }

  // Only permit top-level tab URL fallback when Chrome explicitly identifies frameId 0.
  if (
    sender.frameId === 0 &&
    typeof sender.tab?.url === "string" &&
    sender.tab.url.length > 0
  ) {
    return sender.tab.url;
  }

  return "";
}

/**
 * Validates an unknown content-script batch and normalizes each interaction into
 * an authoritative FieldEvent using Chrome-provided sender metadata only.
 */
export function normalizeContentInteractionsFromSender(
  rawMessage: unknown,
  sender: chrome.runtime.MessageSender,
  now: number = Date.now(),
): SenderNormalizationResult {
  if (sender.tab?.incognito === true) {
    return {
      ok: false,
      reason: "INCOGNITO_DISABLED",
      message: "Incognito monitoring is disabled.",
    };
  }

  const tabId = sender.tab?.id;
  if (typeof tabId !== "number" || !Number.isInteger(tabId) || tabId < 0) {
    return {
      ok: false,
      reason: "MISSING_TAB_ID",
      message: "Sender tab ID is missing or invalid.",
    };
  }

  const rawSenderUrl = resolveSenderOriginUrl(sender);
  const pageOrigin = toPageOrigin(rawSenderUrl);
  if (pageOrigin === null) {
    return {
      ok: false,
      reason: "RESTRICTED_ORIGIN",
      message: "Sender origin is missing or uses a restricted scheme.",
    };
  }

  if (!isContentFieldBatchMessage(rawMessage)) {
    return {
      ok: false,
      reason: "INVALID_PAYLOAD",
      message: "Malformed or unsafe field interaction batch.",
    };
  }

  if (!Number.isFinite(now)) {
    return {
      ok: false,
      reason: "INVALID_PAYLOAD",
      message: "Invalid reference timestamp.",
    };
  }

  const maxAllowedTimestamp = now + MONITORING_MAX_FUTURE_SKEW_MS;
  if (
    rawMessage.interactions.some(
      (interaction) => interaction.timestamp > maxAllowedTimestamp,
    )
  ) {
    return {
      ok: false,
      reason: "INVALID_PAYLOAD",
      message: "Field interaction timestamp exceeds allowed clock skew.",
    };
  }

  const rawFrameId = sender.frameId;
  const hasValidFrameId =
    typeof rawFrameId === "number" &&
    Number.isInteger(rawFrameId) &&
    rawFrameId >= 0;
  const frameId = hasValidFrameId ? rawFrameId : -1;

  const events: FieldEvent[] = rawMessage.interactions.map((interaction) => {
    const limitationSet = new Set<FieldLimitationCode>(
      interaction.limitations ?? [],
    );
    if (!hasValidFrameId) {
      limitationSet.add("missing_frame_id");
    }

    const baseEvent: FieldEvent = {
      eventId: interaction.eventId,
      schemaVersion: 1,
      fieldId: interaction.fieldId,
      controlKind: interaction.controlKind,
      fieldType: interaction.fieldType,
      sensitivityHint: interaction.sensitivityHint,
      eventType: interaction.eventType,
      inShadowDom: interaction.inShadowDom,
      timestamp: interaction.timestamp,
      sequence: interaction.sequence,
      tabId,
      frameId,
      pageOrigin,
    };

    if (limitationSet.size > 0) {
      return {
        ...baseEvent,
        limitations: [...limitationSet],
      };
    }

    return baseEvent;
  });

  return { ok: true, events };
}
