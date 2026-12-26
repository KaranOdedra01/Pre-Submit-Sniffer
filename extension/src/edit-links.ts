import type { FieldEvent, MatchCategory, NetworkEvent } from "./shared/types";

const hints = { email: "email", phone: "tel", card: "card_like" } as const;

export type Link = { kind: MatchCategory; edit: FieldEvent | null | undefined };

// Explicit isolated-world references only. Never infer an edit from proximity,
// fieldId or category alone. Null preserves ambiguity even after history eviction.
export function resolveEdits(event: NetworkEvent, edits?: ReadonlyMap<string, FieldEvent>): Link[] {
  const evidence = event.evidence;
  if (!evidence || evidence.category === "none") return [];
  const kinds = evidence.categories ?? [evidence.category];
  return kinds.map((kind, index) => {
    const id = evidence.editIds?.[index];
    if (id === null) return { kind, edit: null };
    const edit = id ? edits?.get(id) : undefined;
    const valid = edit && edit.eventId === id && edit.tabId === event.tabId &&
      event.frameId >= 0 && edit.frameId === event.frameId && edit.pageOrigin === event.pageOrigin &&
      edit.controlKind === "input" && edit.eventType === "input" &&
      edit.fieldType !== "password" && edit.sensitivityHint === hints[kind] &&
      edit.timestamp <= event.timestamp && event.timestamp - edit.timestamp < 15000;
    return { kind, edit: valid ? edit : undefined };
  });
}
