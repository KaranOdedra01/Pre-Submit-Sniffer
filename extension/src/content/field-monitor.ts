import { connectNetwork } from "./network";
import { credentialField, matchingType, parseAutocompleteToken } from "../shared/field-context";
import { createSyntheticFieldId } from "../security/redaction.js";
import { getChromeRuntime } from "../shared/chrome-runtime.js";
import type {
  ContentFieldInteraction,
  FieldControlKind,
  FieldInteractionType,
  FieldSensitivityHint,
  SupportedFieldType,
} from "../shared/types.js";
import {
  isExtensionToContentMessage,
  isMonitoringRuntimeResponse,
} from "../shared/validation.js";
import { createDomObserver } from "./dom-observer.js";
import {
  ContentMessageBridge,
  type MessageBridgeDiagnostics,
  type MessageBridgeTransport,
  type PageHideFlushResult,
} from "./message-bridge.js";

const ACTIVE_MONITOR_SYMBOL = Symbol.for("pss.fieldMonitorActive.v1");
const PAGESHOW_LISTENER_SYMBOL = Symbol.for("pss.fieldMonitorPageShow.v1");

const IGNORED_INPUT_TYPES: ReadonlySet<string> = new Set([
  "hidden",
  "button",
  "submit",
  "reset",
  "image",
]);

const SUPPORTED_INPUT_TYPES: ReadonlySet<SupportedFieldType> = new Set([
  "text",
  "password",
  "email",
  "tel",
  "number",
  "search",
  "url",
  "date",
  "datetime-local",
  "month",
  "week",
  "time",
  "checkbox",
  "radio",
  "file",
]);

const AUTOCOMPLETE_HINT_MAP: ReadonlyMap<string, FieldSensitivityHint> =
  new Map([
    ["current-password", "password"],
    ["new-password", "password"],
    ["one-time-code", "password"],
    ["email", "email"],
    ["tel", "tel"],
    ["tel-national", "tel"],
    ["tel-country-code", "tel"],
    ["tel-area-code", "tel"],
    ["tel-local", "tel"],
    ["tel-extension", "tel"],
    ["cc-number", "card_like"],
    ["cc-exp", "card_like"],
    ["cc-exp-month", "card_like"],
    ["cc-exp-year", "card_like"],
    ["cc-csc", "card_like"],
    ["cc-name", "card_like"],
    ["name", "text_or_other"],
    ["given-name", "text_or_other"],
    ["family-name", "text_or_other"],
    ["username", "text_or_other"],
    ["street-address", "text_or_other"],
    ["postal-code", "text_or_other"],
    ["country", "text_or_other"],
  ]);

interface ClassifiedControl {
  readonly element: Element;
  readonly controlKind: FieldControlKind;
  readonly fieldType: SupportedFieldType;
  readonly sensitivityHint: FieldSensitivityHint;
}

export interface FieldMonitorHandle {
  teardown(): void;
  flushOnPageHide(): Promise<PageHideFlushResult>;
  getDiagnostics(): MessageBridgeDiagnostics;
}

export interface InitFieldMonitorOptions {
  readonly documentRef?: Document;
  readonly windowRef?: Window;
  readonly transport?: MessageBridgeTransport;
  readonly now?: () => number;
  readonly createId?: () => string;
}

function createEventId(): string {
  if (
    typeof globalThis.crypto !== "undefined" &&
    typeof globalThis.crypto.randomUUID === "function"
  ) {
    return globalThis.crypto.randomUUID();
  }
  const rand = Math.random().toString(36).slice(2, 12);
  return `evt_${String(Date.now())}_${rand}`;
}

/**
 * Inspects the element's autocomplete attribute transiently in memory against
 * an explicit allowlist of recognized tokens, returning only a predefined
 * FieldSensitivityHint. Raw autocomplete strings are never retained or emitted.
 */
function classifyAutocompleteHint(
  element: Element,
): FieldSensitivityHint | null {
  if (!element.hasAttribute("autocomplete")) {
    return null;
  }

  const candidateToken = parseAutocompleteToken(element);
  if (candidateToken === undefined) {
    return "unknown";
  }

  return AUTOCOMPLETE_HINT_MAP.get(candidateToken) ?? "unknown";
}

function resolveContentEditableHost(start: Element): Element | null {
  let current: Element | null = start;
  while (current !== null) {
    const attr = current.getAttribute("contenteditable");
    if (attr !== null) {
      const normalized = attr.trim().toLowerCase();
      if (normalized === "false") {
        return null;
      }
      if (
        normalized === "" ||
        normalized === "true" ||
        normalized === "plaintext-only"
      ) {
        return current;
      }
    }
    current = current.parentElement;
  }
  return null;
}

function classifyControlElement(start: Element): ClassifiedControl | null {
  if (credentialField(start)) return null;
  const tag = start.tagName.toUpperCase();

  if (tag === "INPUT") {
    const rawType = (start.getAttribute("type") ?? "text").trim().toLowerCase();
    const effectiveType = rawType.length === 0 ? "text" : rawType;
    if (IGNORED_INPUT_TYPES.has(effectiveType)) {
      return null;
    }

    const fieldType: SupportedFieldType = SUPPORTED_INPUT_TYPES.has(
      effectiveType as SupportedFieldType,
    )
      ? (effectiveType as SupportedFieldType)
      : "other";

    let sensitivityHint: FieldSensitivityHint;
    if (fieldType === "password") {
      sensitivityHint = "password";
    } else {
      const acHint = classifyAutocompleteHint(start);
      if (acHint !== null && acHint !== "unknown") {
        sensitivityHint = acHint;
      } else if (fieldType === "email") {
        sensitivityHint = "email";
      } else if (fieldType === "tel") {
        sensitivityHint = "tel";
      } else {
        sensitivityHint = "unknown";
      }
    }

    return {
      element: start,
      controlKind: "input",
      fieldType,
      sensitivityHint,
    };
  }

  if (tag === "TEXTAREA") {
    return {
      element: start,
      controlKind: "textarea",
      fieldType: "textarea",
      sensitivityHint: classifyAutocompleteHint(start) ?? "unknown",
    };
  }

  if (tag === "SELECT") {
    return {
      element: start,
      controlKind: "select",
      fieldType: start.hasAttribute("multiple")
        ? "select-multiple"
        : "select-one",
      sensitivityHint: classifyAutocompleteHint(start) ?? "unknown",
    };
  }

  const editableHost = resolveContentEditableHost(start);
  if (editableHost !== null) {
    return {
      element: editableHost,
      controlKind: "contenteditable",
      fieldType: "contenteditable",
      sensitivityHint: "unknown",
    };
  }

  return null;
}

function mapDomEventToInteractionType(
  domEventType: string,
): FieldInteractionType | null {
  switch (domEventType) {
    case "pss:read":
      return "script_read";
    case "focusin":
      return "focus";
    case "focusout":
      return "blur";
    case "input":
      return "input";
    case "change":
      return "change";
    case "submit":
      return "submit";
    default:
      return null;
  }
}

function isNodeShadowRoot(node: Node): boolean {
  return typeof ShadowRoot !== "undefined" && node instanceof ShadowRoot;
}

export function initFieldMonitor(
  options: InitFieldMonitorOptions = {},
): FieldMonitorHandle {
  const globalScope = globalThis as Record<symbol, unknown>;
  const existing = globalScope[ACTIVE_MONITOR_SYMBOL] as
    | FieldMonitorHandle
    | undefined;
  if (existing !== undefined) {
    return existing;
  }

  const doc = options.documentRef ?? document;
  const win = options.windowRef ?? window;
  const now = options.now ?? Date.now;
  const createId = options.createId ?? createEventId;
  const runtime = getChromeRuntime();

  const transport: MessageBridgeTransport = options.transport ?? {
    sendMessage: (message: unknown) => {
      if (!runtime) {
        return Promise.reject(new Error("Extension context invalidated."));
      }
      return runtime.sendMessage(message);
    },
    now,
    createId,
  };

  let tornDown = false;
  let hiding = false;
  let readinessTimer: ReturnType<typeof setTimeout> | undefined;
  let nextFieldIndex = 1;
  let nextSequence = 1;
  const fieldIds = new WeakMap<Element, string>();
  const recentEdits = new WeakMap<Element, number>();
  const matchingEdits = new Map<WeakRef<HTMLInputElement>, { category: string; until: number; eventId: string }>();
  function forgetEdits(target?: Element) {
    for (const [ref, edit] of matchingEdits) {
      const input = ref.deref();
      if (!input?.isConnected || credentialField(input) || edit.until <= now() ||
          input === target || input.form === target) matchingEdits.delete(ref);
    }
  }
  const handledEvents = new WeakSet<Event>();

  const getOrAssignFieldId = (element: Element): string => {
    const existingId = fieldIds.get(element);
    if (existingId !== undefined) {
      return existingId;
    }
    const assigned = createSyntheticFieldId(nextFieldIndex);
    nextFieldIndex += 1;
    fieldIds.set(element, assigned);
    return assigned;
  };

  let removeRuntimeListener: (() => void) | null = null;
  let domObserver: ReturnType<typeof createDomObserver> | null = null;

  let disconnectNetwork: (() => void) | undefined;
  const teardown = (): void => {
    if (tornDown) {
      return;
    }
    tornDown = true;
    clearTimeout(readinessTimer);

    win.removeEventListener("pss:read", handleCaptureEvent, true);
    win.removeEventListener("pagehide", onPageHide);
    domObserver?.disconnectAll();
    removeRuntimeListener?.();
    disconnectNetwork?.();
    matchingEdits.clear();
    bridge.stop();

    if (globalScope[ACTIVE_MONITOR_SYMBOL] === handle) {
      Reflect.deleteProperty(globalScope, ACTIVE_MONITOR_SYMBOL);
    }
  };

  const bridge = new ContentMessageBridge(transport, teardown);

  const handleCaptureEvent = (event: Event): void => {
    if (tornDown || handledEvents.has(event)) {
      return;
    }
    handledEvents.add(event);

    const interactionType = mapDomEventToInteractionType(event.type);
    if (interactionType === null) {
      return;
    }
    // The production listener accepts only browser-generated interactions.
    // The injected transport also supports synthetic fixture events in jsdom.
    if (!options.transport && !event.isTrusted && interactionType !== "script_read") return;

    const path =
      typeof event.composedPath === "function"
        ? event.composedPath()
        : event.target
          ? [event.target]
          : [];

    // Discover open ShadowRoots along composedPath() without prototype patching.
    // Composed events (focusin, focusout, input) reveal post-load open ShadowRoots
    // on first interaction so subsequent non-composed events (change, submit) are
    // also observed; pre-focus non-composed events and closed Shadow DOM remain unobserved.
    for (const entry of path) {
      if (entry instanceof Element && entry.shadowRoot !== null) {
        domObserver?.observeOpenShadowRoot(entry);
      }
    }

    const rawTarget = path[0] ?? event.target;
    let targetElement: Element | null = null;
    if (rawTarget instanceof Element) {
      targetElement = rawTarget;
    } else if (rawTarget instanceof Node) {
      targetElement = rawTarget.parentElement;
    }

    if (targetElement === null) {
      return;
    }

    if (interactionType === "submit") {
      let formElement: Element | null = null;
      if (targetElement.tagName.toUpperCase() === "FORM") {
        formElement = targetElement;
      } else {
        for (const entry of path) {
          if (
            entry instanceof Element &&
            entry.tagName.toUpperCase() === "FORM"
          ) {
            formElement = entry;
            break;
          }
        }
      }

      if (formElement === null) {
        return;
      }
      forgetEdits(formElement);

      const interaction: ContentFieldInteraction = {
        eventId: createId(),
        fieldId: getOrAssignFieldId(formElement),
        controlKind: "form",
        fieldType: "form",
        sensitivityHint: "unknown",
        eventType: "submit",
        inShadowDom: isNodeShadowRoot(formElement.getRootNode()),
        timestamp: now(),
        sequence: nextSequence,
      };
      nextSequence += 1;
      bridge.enqueueInteraction(interaction);
      return;
    }

    const classified = classifyControlElement(targetElement);
    if (classified === null) {
      return;
    }

    const eventId = createId();
    const supported =
      classified.controlKind === "input" &&
      classified.fieldType !== "password" &&
      ["email", "tel", "card_like"].includes(classified.sensitivityHint);
    if (interactionType === "input" && event.isTrusted) {
      forgetEdits(targetElement);
      if (targetElement instanceof HTMLInputElement && targetElement.type !== "password") {
        const type = matchingType(targetElement);
        const category = type === "cc-number" ? "card" : type === "tel" ? "phone" : type;
        if (category) {
          if (matchingEdits.size >= 32) {
            const oldest = matchingEdits.keys().next().value;
            if (oldest) matchingEdits.delete(oldest);
          }
          matchingEdits.set(new WeakRef(targetElement), { category, until: now() + 15000, eventId });
        }
      }
      recentEdits.delete(targetElement);
      if (supported) recentEdits.set(targetElement, now() + 15000);
    }
    if (interactionType === "script_read") {
      if (!supported || !disconnectNetwork || (recentEdits.get(targetElement) ?? 0) <= now()) {
        return;
      }
      recentEdits.delete(targetElement);
    }

    const interaction: ContentFieldInteraction = {
      eventId,
      fieldId: getOrAssignFieldId(classified.element),
      controlKind: classified.controlKind,
      fieldType: classified.fieldType,
      sensitivityHint: classified.sensitivityHint,
      eventType: interactionType,
      inShadowDom: isNodeShadowRoot(classified.element.getRootNode()),
      timestamp: now(),
      sequence: nextSequence,
    };
    nextSequence += 1;
    bridge.enqueueInteraction(interaction);
  };

  const attachRootListeners = (root: Document | ShadowRoot): void => {
    root.addEventListener("focusin", handleCaptureEvent, true);
    root.addEventListener("focusout", handleCaptureEvent, true);
    root.addEventListener("input", handleCaptureEvent, true);
    root.addEventListener("change", handleCaptureEvent, true);
    root.addEventListener("submit", handleCaptureEvent, true);
  };

  const activeDomObserver = createDomObserver(attachRootListeners, (root) => {
    root.removeEventListener("focusin", handleCaptureEvent, true);
    root.removeEventListener("focusout", handleCaptureEvent, true);
    root.removeEventListener("input", handleCaptureEvent, true);
    root.removeEventListener("change", handleCaptureEvent, true);
    root.removeEventListener("submit", handleCaptureEvent, true);
  });
  domObserver = activeDomObserver;
  activeDomObserver.observeDocument(doc);

  const onPageHide = (): void => {
    if (tornDown || hiding) {
      return;
    }
    hiding = true;
    clearTimeout(readinessTimer);
    activeDomObserver.disconnectAll();
    void bridge.flushOnPageHide().finally(() => {
      if (runtime?.id) void transport.sendMessage({ type: "FIELD_MONITOR_STOPPED" }).catch(() => undefined);
      teardown();
    });
  };

  win.addEventListener("pss:read", handleCaptureEvent, true);
  win.addEventListener("pagehide", onPageHide);

  const handle: FieldMonitorHandle = {
    teardown,
    flushOnPageHide: async () => {
      activeDomObserver.disconnectAll();
      const result = await bridge.flushOnPageHide();
      teardown();
      return result;
    },
    getDiagnostics: () => bridge.getDiagnostics(),
  };

  globalScope[ACTIVE_MONITOR_SYMBOL] = handle;

  if (runtime) {
    let generation = 0;
    const onRuntimeMessage = (
      message: unknown,
      sender: chrome.runtime.MessageSender,
      sendResponse: (response?: unknown) => void,
    ): boolean => {
      if (runtime.id && sender.id === runtime.id && sender.tab === undefined && message === "PSS_RECHECK" && !hiding) {
        clearTimeout(readinessTimer);
        void start(0, ++generation);
        sendResponse({ ok: true });
        return false;
      }
      if (
        sender.id === runtime.id &&
        sender.tab === undefined &&
        isExtensionToContentMessage(message)
      ) {
        teardown();
        sendResponse({ ok: true });
      }
      return false;
    };

    runtime.onMessage.addListener(onRuntimeMessage);
    removeRuntimeListener = () => {
      if (runtime.id) runtime.onMessage.removeListener(onRuntimeMessage);
    };

    // Only retry a child handshake or a cleanup recheck. Never retry a permission
    // denial, a malformed reply or a page request.
    const delays = [100, 400];
    const start = async (attempt: number, revision: number): Promise<void> => {
      const stopped = () => tornDown || hiding || revision !== generation;
      if (stopped()) return;
      const retry = () => {
        const delay = delays[attempt];
        if (stopped()) return;
        if ((win.top === win && revision === 0) || !runtime.id || delay === undefined) {
          teardown();
          return;
        }
        readinessTimer = setTimeout(() => { void start(attempt + 1, revision); }, delay);
      };
      let response: unknown;
      try {
        response = await transport.sendMessage({ type: "FIELD_MONITOR_READY" });
      } catch {
        retry();
        return;
      }
      if (stopped()) return;
      if (isMonitoringRuntimeResponse(response) && !response.ok && response.errorCode === "INTERNAL_ERROR") {
        retry();
        return;
      }
      try {
        if (
          !isMonitoringRuntimeResponse(response) ||
          !response.ok ||
          response.kind !== "MONITOR_READY_RECORDED"
        ) {
          teardown();
        } else if (
          !disconnectNetwork && typeof chrome !== "undefined" &&
          typeof chrome.runtime.id === "string"
        ) {
          disconnectNetwork = connectNetwork((category) => {
            forgetEdits();
            const edits = [...matchingEdits.values()].filter((edit) => edit.category === category);
            return edits.length > 1 ? null : edits[0]?.eventId;
          });
        }
      } catch {
        teardown();
      }
    };
    void start(0, generation);
  }

  return handle;
}

export function registerBfcacheRecovery(
  win: Window = window,
  start: () => unknown = initFieldMonitor,
): () => void {
  const globalScope = globalThis as Record<symbol, unknown>;
  if (globalScope[PAGESHOW_LISTENER_SYMBOL] !== undefined) {
    return globalScope[PAGESHOW_LISTENER_SYMBOL] as () => void;
  }
  const onPageShow = (event: PageTransitionEvent): void => {
    if (event.persisted && getChromeRuntime() !== undefined) {
      start();
    }
  };
  win.addEventListener("pageshow", onPageShow);
  const cleanup = () => {
    win.removeEventListener("pageshow", onPageShow);
    if (globalScope[PAGESHOW_LISTENER_SYMBOL] === cleanup) {
      Reflect.deleteProperty(globalScope, PAGESHOW_LISTENER_SYMBOL);
    }
  };
  globalScope[PAGESHOW_LISTENER_SYMBOL] = cleanup;
  return cleanup;
}

if (typeof document !== "undefined" && getChromeRuntime() !== undefined) {
  initFieldMonitor();
  registerBfcacheRecovery();
}
