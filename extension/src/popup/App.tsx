import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  ExtensionStatusSnapshot,
  MonitoringStateSummary,
  MonitoringStatus,
  SiteAccessMode,
} from "../shared/types.js";
import {
  createPopupClient,
  type ActiveTabInfo,
  type PopupBrowserAdapters,
} from "./popup-client.js";

type LoadState =
  | { readonly kind: "loading" }
  | {
      readonly kind: "ready";
      readonly extensionStatus: ExtensionStatusSnapshot;
      readonly activeTab: ActiveTabInfo;
      readonly summary: MonitoringStateSummary;
    }
  | { readonly kind: "error"; readonly message: string };

type ClearConfirmScope = "none" | "origin" | "all";

const READINESS_POLL_INTERVAL_MS = 100;
const MAX_READINESS_POLL_ATTEMPTS = 10;

export type AppProps = PopupBrowserAdapters;

function formatStatusLabel(status: MonitoringStatus): string {
  switch (status) {
    case "active":
      return "Monitoring Active";
    case "paused":
      return "Monitoring Paused";
    case "unavailable":
      return "Monitoring Unavailable";
  }
}

function formatStatusClasses(status: MonitoringStatus): string {
  switch (status) {
    case "active":
      return "border-emerald-300 bg-emerald-50 text-emerald-900";
    case "paused":
      return "border-amber-300 bg-amber-50 text-amber-900";
    case "unavailable":
      return "border-slate-300 bg-slate-100 text-slate-800";
  }
}

function formatAccessMode(mode: SiteAccessMode): string {
  switch (mode) {
    case "active_tab_temporary":
      return "Temporary tab access";
    case "persistent_origin":
      return "Persistent origin access";
    case "none":
      return "Not authorized";
  }
}

function describeStatusDetail(
  activeTab: ActiveTabInfo,
  summary: MonitoringStateSummary,
): string {
  if (activeTab.incognito) {
    return "Field monitoring is disabled in Incognito windows.";
  }

  if (summary.currentOrigin === null) {
    return "Unavailable on restricted Chrome or non-HTTP(S) pages.";
  }

  if (!summary.globalEnabled) {
    return "Global field monitoring is paused across all sites.";
  }

  if (summary.pausedOrigins.includes(summary.currentOrigin)) {
    return "Monitoring is paused for this origin.";
  }

  if (summary.siteAccessMode === "none") {
    return "Grant temporary tab access or persistent origin permission to monitor supported form controls.";
  }

  if (summary.status === "unavailable") {
    return "Site access is authorized, but the page monitor is not ready yet. Activate or reload this tab.";
  }

  return "Recording local field interaction metadata only. Values, passwords, and page text are never read or stored.";
}

export function App({
  sendMessage,
  getActiveTab,
  requestOriginPermission,
  removeOriginPermission,
  subscribeSessionChanges,
}: AppProps) {
  const client = useMemo(
    () =>
      createPopupClient({
        ...(sendMessage !== undefined ? { sendMessage } : {}),
        ...(getActiveTab !== undefined ? { getActiveTab } : {}),
        ...(requestOriginPermission !== undefined
          ? { requestOriginPermission }
          : {}),
        ...(removeOriginPermission !== undefined
          ? { removeOriginPermission }
          : {}),
        ...(subscribeSessionChanges !== undefined
          ? { subscribeSessionChanges }
          : {}),
      }),
    [
      sendMessage,
      getActiveTab,
      requestOriginPermission,
      removeOriginPermission,
      subscribeSessionChanges,
    ],
  );

  const [loadState, setLoadState] = useState<LoadState>({ kind: "loading" });
  const [busyAction, setBusyAction] = useState<boolean>(false);
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState<ClearConfirmScope>("none");

  const mountedRef = useRef<boolean>(true);
  const readinessTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const readinessUnsubscribeRef = useRef<(() => void) | null>(null);
  const readinessAttemptIdRef = useRef<number>(0);

  const clearReadinessWaiters = useCallback(() => {
    readinessAttemptIdRef.current += 1;
    if (readinessTimerRef.current !== null) {
      clearTimeout(readinessTimerRef.current);
      readinessTimerRef.current = null;
    }
    if (readinessUnsubscribeRef.current !== null) {
      readinessUnsubscribeRef.current();
      readinessUnsubscribeRef.current = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearReadinessWaiters();
    };
  }, [clearReadinessWaiters]);

  useEffect(() => {
    let cancelled = false;

    async function loadInitialState() {
      try {
        const extensionStatus = await client.getExtensionStatus();
        const activeTab = await client.getActiveTab();
        const summary = await client.getMonitoringState(activeTab.tabId);

        if (cancelled || !mountedRef.current) {
          return;
        }

        setLoadState({
          kind: "ready",
          extensionStatus,
          activeTab,
          summary,
        });
      } catch (error: unknown) {
        if (cancelled || !mountedRef.current) {
          return;
        }
        const message =
          error instanceof Error
            ? error.message
            : "Could not contact the extension service worker.";
        setLoadState({ kind: "error", message });
      }
    }

    void loadInitialState();

    return () => {
      cancelled = true;
    };
  }, [client]);

  async function refreshSummary(
    tabId: number | null,
  ): Promise<MonitoringStateSummary> {
    const nextSummary = await client.getMonitoringState(tabId);
    if (mountedRef.current) {
      setLoadState((prev) =>
        prev.kind === "ready" ? { ...prev, summary: nextSummary } : prev,
      );
    }
    return nextSummary;
  }

  async function runAction(task: () => Promise<void>) {
    clearReadinessWaiters();
    setBusyAction(true);
    setActionError(null);
    setActionFeedback(null);
    try {
      await task();
    } catch (error: unknown) {
      if (mountedRef.current) {
        setActionError(
          error instanceof Error
            ? error.message
            : "Failed to complete monitoring action.",
        );
      }
    } finally {
      if (mountedRef.current) {
        setBusyAction(false);
      }
    }
  }

  function startBoundedReadinessWaiter(tabId: number) {
    const attemptId = readinessAttemptIdRef.current;
    let pollAttempts = 0;
    let inFlight = false;
    let finished = false;

    const isWaiterActive = (): boolean =>
      !finished &&
      mountedRef.current &&
      readinessAttemptIdRef.current === attemptId;

    const finalizeTimedOut = () => {
      if (!isWaiterActive()) {
        return;
      }
      finished = true;
      clearReadinessWaiters();
      setActionFeedback(null);
      setActionError(
        "Temporary access was granted, but page monitor readiness was not confirmed. Reload the tab or try again.",
      );
    };

    const scheduleNextPoll = () => {
      if (!isWaiterActive()) {
        return;
      }
      if (pollAttempts >= MAX_READINESS_POLL_ATTEMPTS) {
        finalizeTimedOut();
        return;
      }
      readinessTimerRef.current = setTimeout(() => {
        readinessTimerRef.current = null;
        pollAttempts += 1;
        void runCheck();
      }, READINESS_POLL_INTERVAL_MS);
    };

    const runCheck = async () => {
      if (inFlight || !isWaiterActive()) {
        return;
      }
      inFlight = true;
      try {
        const nextSummary = await refreshSummary(tabId);
        if (!isWaiterActive()) {
          return;
        }
        if (nextSummary.status === "active") {
          finished = true;
          clearReadinessWaiters();
          setActionError(null);
          setActionFeedback("Temporary tab monitoring activated.");
          return;
        }
        if (nextSummary.status !== "unavailable") {
          finished = true;
          clearReadinessWaiters();
          setActionFeedback(null);
          return;
        }
      } catch {
        // Keep bounded polling until either readiness confirms or attempts exhaust.
      } finally {
        inFlight = false;
        if (isWaiterActive() && readinessTimerRef.current === null) {
          scheduleNextPoll();
        }
      }
    };

    readinessUnsubscribeRef.current = client.subscribeSessionChanges(() => {
      if (!isWaiterActive()) {
        return;
      }
      if (readinessTimerRef.current !== null) {
        clearTimeout(readinessTimerRef.current);
        readinessTimerRef.current = null;
      }
      void runCheck();
    });

    scheduleNextPoll();
  }

  function handleActivateTab(tabId: number) {
    void runAction(async () => {
      setConfirmClear("none");
      await client.activateTabMonitoring(tabId);
      const updated = await refreshSummary(tabId);
      if (!mountedRef.current) {
        return;
      }
      if (updated.status === "active") {
        setActionFeedback("Temporary tab monitoring activated.");
        return;
      }
      if (updated.status === "unavailable") {
        setActionFeedback(
          "Temporary tab authorization granted. Waiting for page monitor readiness...",
        );
        startBoundedReadinessWaiter(tabId);
        return;
      }
      setActionFeedback(null);
    });
  }

  function handleGrantPersistent(pageOrigin: string, tabId: number | null) {
    const support = client.checkPersistentSupport(pageOrigin);
    if (!support.supported || support.matchPattern === undefined) {
      setActionError(
        support.reason ??
          "Persistent monitoring is unavailable for this origin.",
      );
      return;
    }

    const matchPattern = support.matchPattern;
    void runAction(async () => {
      setConfirmClear("none");
      const granted = await client.requestOriginPermission(matchPattern);
      if (!granted) {
        if (mountedRef.current) {
          setActionFeedback(
            "Site permission request was denied. No persistent access was granted.",
          );
        }
        return;
      }

      await client.syncOriginPermissions();
      await refreshSummary(tabId);
      if (mountedRef.current) {
        setActionFeedback("Persistent monitoring enabled for this origin.");
      }
    });
  }

  function handleRevokePersistent(pageOrigin: string, tabId: number | null) {
    const support = client.checkPersistentSupport(pageOrigin);
    if (!support.supported || support.matchPattern === undefined) {
      setActionError(
        support.reason ??
          "Persistent monitoring is unavailable for this origin.",
      );
      return;
    }

    const matchPattern = support.matchPattern;
    void runAction(async () => {
      setConfirmClear("none");
      await client.removeOriginPermission(matchPattern);
      await client.syncOriginPermissions();
      await refreshSummary(tabId);
      if (mountedRef.current) {
        setActionFeedback("Persistent permission revoked for this origin.");
      }
    });
  }

  function handleToggleGlobal(nextEnabled: boolean, tabId: number | null) {
    void runAction(async () => {
      setConfirmClear("none");
      await client.setGlobalMonitoring(nextEnabled);
      await refreshSummary(tabId);
      if (mountedRef.current) {
        setActionFeedback(
          nextEnabled
            ? "Global monitoring resumed."
            : "Global monitoring paused.",
        );
      }
    });
  }

  function handleToggleOriginPause(
    pageOrigin: string,
    nextPaused: boolean,
    tabId: number | null,
  ) {
    void runAction(async () => {
      setConfirmClear("none");
      await client.setOriginPaused(pageOrigin, nextPaused);
      await refreshSummary(tabId);
      if (mountedRef.current) {
        setActionFeedback(
          nextPaused
            ? "Monitoring paused for this origin."
            : "Monitoring resumed for this origin.",
        );
      }
    });
  }

  function handleConfirmClear(
    scope: "origin" | "all",
    pageOrigin: string | null,
    tabId: number | null,
  ) {
    void runAction(async () => {
      const removed = await client.clearMonitoringHistory(
        scope,
        scope === "origin" && pageOrigin !== null ? pageOrigin : undefined,
      );
      await refreshSummary(tabId);
      if (mountedRef.current) {
        setConfirmClear("none");
        setActionFeedback(
          `Cleared ${String(removed)} recorded metadata event${removed === 1 ? "" : "s"}.`,
        );
      }
    });
  }

  return (
    <main className="w-[360px] p-4 text-sm text-slate-800">
      <header className="border-b border-slate-200 pb-3">
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-base font-semibold text-slate-900">
            Pre-Submit Sniffer
          </h1>
          <span className="rounded bg-slate-200 px-2 py-0.5 text-xs font-medium text-slate-700">
            M1 Field Monitor
          </span>
        </div>
        <p className="mt-1 text-xs text-slate-600">
          Your data shouldn&apos;t leave before you say so.
        </p>
      </header>

      <section className="mt-3 space-y-3" aria-live="polite">
        {loadState.kind === "loading" && (
          <p className="rounded-md border border-slate-200 bg-white p-3 text-xs text-slate-600">
            Checking extension service worker status...
          </p>
        )}

        {loadState.kind === "error" && (
          <div
            role="alert"
            className="rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900"
          >
            <p className="font-medium">Service worker unavailable</p>
            <p className="mt-1 text-amber-800">{loadState.message}</p>
          </div>
        )}

        {loadState.kind === "ready" && (
          <ReadyPopupView
            extensionStatus={loadState.extensionStatus}
            activeTab={loadState.activeTab}
            summary={loadState.summary}
            busyAction={busyAction}
            actionError={actionError}
            actionFeedback={actionFeedback}
            confirmClear={confirmClear}
            checkPersistentSupport={(origin) =>
              client.checkPersistentSupport(origin)
            }
            onActivateTab={handleActivateTab}
            onGrantPersistent={handleGrantPersistent}
            onRevokePersistent={handleRevokePersistent}
            onToggleGlobal={handleToggleGlobal}
            onToggleOriginPause={handleToggleOriginPause}
            onRequestClear={setConfirmClear}
            onCancelClear={() => {
              setConfirmClear("none");
            }}
            onConfirmClear={handleConfirmClear}
          />
        )}
      </section>
    </main>
  );
}

interface ReadyPopupViewProps {
  readonly extensionStatus: ExtensionStatusSnapshot;
  readonly activeTab: ActiveTabInfo;
  readonly summary: MonitoringStateSummary;
  readonly busyAction: boolean;
  readonly actionError: string | null;
  readonly actionFeedback: string | null;
  readonly confirmClear: ClearConfirmScope;
  readonly checkPersistentSupport: (pageOrigin: string) => {
    readonly supported: boolean;
    readonly reason?: string;
  };
  readonly onActivateTab: (tabId: number) => void;
  readonly onGrantPersistent: (origin: string, tabId: number | null) => void;
  readonly onRevokePersistent: (origin: string, tabId: number | null) => void;
  readonly onToggleGlobal: (nextEnabled: boolean, tabId: number | null) => void;
  readonly onToggleOriginPause: (
    origin: string,
    nextPaused: boolean,
    tabId: number | null,
  ) => void;
  readonly onRequestClear: (scope: ClearConfirmScope) => void;
  readonly onCancelClear: () => void;
  readonly onConfirmClear: (
    scope: "origin" | "all",
    origin: string | null,
    tabId: number | null,
  ) => void;
}

function ReadyPopupView({
  extensionStatus,
  activeTab,
  summary,
  busyAction,
  actionError,
  actionFeedback,
  confirmClear,
  checkPersistentSupport,
  onActivateTab,
  onGrantPersistent,
  onRevokePersistent,
  onToggleGlobal,
  onToggleOriginPause,
  onRequestClear,
  onCancelClear,
  onConfirmClear,
}: ReadyPopupViewProps) {
  const currentOrigin = summary.currentOrigin;
  const tabId = activeTab.tabId;
  const isOriginEligible = currentOrigin !== null && !activeTab.incognito;
  const isOriginPaused =
    currentOrigin !== null && summary.pausedOrigins.includes(currentOrigin);
  const persistentSupport =
    currentOrigin !== null
      ? checkPersistentSupport(currentOrigin)
      : { supported: false };

  return (
    <>
      {actionError !== null && (
        <div
          role="alert"
          className="rounded-md border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-900"
        >
          {actionError}
        </div>
      )}

      {actionFeedback !== null && (
        <div
          role="status"
          className="rounded-md border border-slate-200 bg-white p-2.5 text-xs text-slate-700"
        >
          {actionFeedback}
        </div>
      )}

      <div
        className={`rounded-md border p-3 text-xs ${formatStatusClasses(summary.status)}`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold">
            {formatStatusLabel(summary.status)}
          </span>
          <span className="font-medium">
            {formatAccessMode(summary.siteAccessMode)}
          </span>
        </div>
        <p className="mt-1.5 leading-relaxed">
          {describeStatusDetail(activeTab, summary)}
        </p>
      </div>

      <dl className="divide-y divide-slate-200 rounded-md border border-slate-200 bg-white text-xs">
        <div className="flex items-center justify-between gap-2 px-3 py-2">
          <dt className="text-slate-600">Current origin</dt>
          <dd
            data-testid="current-origin"
            className="truncate font-mono font-medium text-slate-900"
          >
            {activeTab.incognito
              ? "Disabled (Incognito)"
              : (currentOrigin ?? "Unavailable on this page")}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-2 px-3 py-2">
          <dt className="text-slate-600">Origin events</dt>
          <dd
            data-testid="origin-event-count"
            className="font-medium text-slate-900"
          >
            {summary.originEventCount}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-2 px-3 py-2">
          <dt className="text-slate-600">Total local events</dt>
          <dd
            data-testid="total-event-count"
            className="font-medium text-slate-900"
          >
            {summary.totalEventCount}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-2 px-3 py-2">
          <dt className="text-slate-600">Dropped (queue overflow)</dt>
          <dd
            data-testid="dropped-event-count"
            className="font-medium text-slate-900"
          >
            {summary.droppedEventCount}
          </dd>
        </div>
        {summary.latestOriginEvent !== null && (
          <div className="flex items-center justify-between gap-2 px-3 py-2">
            <dt className="text-slate-600">Latest field category</dt>
            <dd className="font-mono text-slate-800">
              {summary.latestOriginEvent.fieldType} (
              {summary.latestOriginEvent.eventType})
            </dd>
          </div>
        )}
        <div className="flex items-center justify-between gap-2 px-3 py-2">
          <dt className="text-slate-600">Service worker</dt>
          <dd className="font-medium text-slate-900">
            Connected (v{extensionStatus.extensionVersion})
          </dd>
        </div>
      </dl>

      {isOriginEligible && tabId !== null && (
        <div className="space-y-2 rounded-md border border-slate-200 bg-white p-3 text-xs">
          <p className="font-medium text-slate-800">Site monitoring controls</p>

          {(summary.siteAccessMode === "none" ||
            (summary.siteAccessMode === "active_tab_temporary" &&
              summary.status === "unavailable" &&
              summary.globalEnabled &&
              !isOriginPaused)) && (
            <button
              type="button"
              disabled={busyAction}
              onClick={() => {
                onActivateTab(tabId);
              }}
              className="w-full rounded bg-slate-900 px-3 py-1.5 font-medium text-white hover:bg-slate-800 disabled:opacity-50"
            >
              Activate on this tab
            </button>
          )}

          {summary.siteAccessMode === "persistent_origin" ? (
            <button
              type="button"
              disabled={busyAction}
              onClick={() => {
                onRevokePersistent(currentOrigin, tabId);
              }}
              className="w-full rounded border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50"
            >
              Revoke persistent access
            </button>
          ) : persistentSupport.supported ? (
            <button
              type="button"
              disabled={busyAction}
              onClick={() => {
                onGrantPersistent(currentOrigin, tabId);
              }}
              className="w-full rounded border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50"
            >
              Always monitor this origin
            </button>
          ) : (
            <p className="rounded bg-slate-100 px-2.5 py-2 text-slate-700">
              {persistentSupport.reason ??
                "Persistent origin permission is unavailable for this origin."}
            </p>
          )}

          <button
            type="button"
            disabled={busyAction}
            onClick={() => {
              onToggleOriginPause(currentOrigin, !isOriginPaused, tabId);
            }}
            className="w-full rounded border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50"
          >
            {isOriginPaused ? "Resume this origin" : "Pause this origin"}
          </button>
        </div>
      )}

      <div className="space-y-2 rounded-md border border-slate-200 bg-white p-3 text-xs">
        <button
          type="button"
          disabled={busyAction}
          onClick={() => {
            onToggleGlobal(!summary.globalEnabled, tabId);
          }}
          className="w-full rounded border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50"
        >
          {summary.globalEnabled
            ? "Pause all monitoring"
            : "Resume global monitoring"}
        </button>

        {confirmClear === "none" ? (
          <div className="flex gap-2">
            {currentOrigin !== null && (
              <button
                type="button"
                disabled={busyAction || summary.originEventCount === 0}
                onClick={() => {
                  onRequestClear("origin");
                }}
                className="flex-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50"
              >
                Clear origin history
              </button>
            )}
            <button
              type="button"
              disabled={busyAction || summary.totalEventCount === 0}
              onClick={() => {
                onRequestClear("all");
              }}
              className="flex-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50"
            >
              Clear all history
            </button>
          </div>
        ) : (
          <div
            role="group"
            aria-label="Confirm history deletion"
            className="space-y-2 rounded border border-amber-300 bg-amber-50 p-2.5"
          >
            <p className="font-medium text-amber-900">
              {confirmClear === "origin"
                ? "Delete locally stored events for this origin?"
                : "Delete all locally stored monitoring events?"}
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busyAction}
                onClick={() => {
                  onConfirmClear(confirmClear, currentOrigin, tabId);
                }}
                className="flex-1 rounded bg-slate-900 px-2.5 py-1.5 font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                Confirm clear
              </button>
              <button
                type="button"
                disabled={busyAction}
                onClick={onCancelClear}
                className="flex-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>

      <p className="rounded-md border border-slate-200 bg-slate-100 p-2.5 text-xs leading-relaxed text-slate-700">
        M1 observes supported form control metadata locally. Passwords, field
        values, page contents, and network payloads are never collected or sent.
      </p>
    </>
  );
}
