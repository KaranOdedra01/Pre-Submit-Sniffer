import { useLanguage } from "../use-language";
import { t, language } from "../i18n";
import { DisplayTools } from "../guide";
import { Brand } from "../activity";
import { fieldAction } from "../history";
import { useHistory } from "../history";
import { AlertSetting, SitePanel } from "../reports";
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
      return t("Monitoring Active");
    case "paused":
      return t("Monitoring Paused");
    case "unavailable":
      return t("Monitoring Unavailable");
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
      return t("Temporary tab access");
    case "persistent_origin":
      return t("Always allowed");
    case "none":
      return t("Not authorized");
  }
}

function describeStatusDetail(
  activeTab: ActiveTabInfo,
  summary: MonitoringStateSummary,
): string {
  if (activeTab.incognito) {
    return t("Field monitoring is disabled in Incognito windows.");
  }

  if (summary.currentOrigin === null) {
    return t("Open a regular website to start monitoring.");
  }

  if (!summary.globalEnabled) {
    return t("Monitoring is paused on all sites.");
  }

  if (summary.pausedOrigins.includes(summary.currentOrigin)) {
    return t("Monitoring is paused for this site.");
  }

  if (summary.siteAccessMode === "none") {
    return t("Turn on monitoring to see what this site tries to send.");
  }

  if (summary.status === "unavailable") {
    return t(
      "Site access is authorized, but the page monitor is not ready yet. Activate or reload this tab.",
    );
  }

  return t("We can see form activity. Some requests may be missed.");
}

export function App({
  sendMessage,
  getActiveTab,
  requestOriginPermission,
  removeOriginPermission,
  subscribeSessionChanges,
}: AppProps) {
  useLanguage();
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
  const [actionFeedback, setActionFeedback] = useState<string | number | null>(
    null,
  );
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
      setActionError("Monitoring did not start. Reload the tab and try again.");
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
          setActionFeedback("Monitoring is on for this tab.");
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
        setActionFeedback("Monitoring is on for this tab.");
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
        support.reason ?? "Persistent monitoring is unavailable for this site.",
      );
      return;
    }

    const matchPattern = support.matchPattern;
    void runAction(async () => {
      setConfirmClear("none");
      const granted = await client.requestOriginPermission(matchPattern);
      if (!granted) {
        if (mountedRef.current) {
          setActionFeedback("Chrome did not give access to this site.");
        }
        return;
      }

      await client.syncOriginPermissions();
      const summary = await refreshSummary(tabId);
      if (mountedRef.current) {
        setActionFeedback(summary.currentOrigin === pageOrigin &&
          summary.siteAccessMode === "persistent_origin" && summary.status === "active"
          ? "Monitoring is on for this site."
          : "Access granted. Check the site status before relying on monitoring.");
      }
    });
  }

  function handleRevokePersistent(pageOrigin: string, tabId: number | null) {
    const support = client.checkPersistentSupport(pageOrigin);
    if (!support.supported || support.matchPattern === undefined) {
      setActionError(
        support.reason ?? "Persistent monitoring is unavailable for this site.",
      );
      return;
    }

    const matchPattern = support.matchPattern;
    void runAction(async () => {
      setConfirmClear("none");
      const removed = await client.removeOriginPermission(matchPattern);
      await client.syncOriginPermissions();
      const summary = await refreshSummary(tabId);
      if (mountedRef.current) {
        setActionFeedback(removed && !summary.authorizedOrigins.includes(pageOrigin)
          ? "Always-on access removed." : "Could not confirm removal of site access.");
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
            ? "Monitoring is back on."
            : "Monitoring is paused on all sites.",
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
            ? "Monitoring paused for this site."
            : "Monitoring resumed for this site.",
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
        setActionFeedback(removed);
      }
    });
  }

  return (
    <main className="popup">
      <header>
        <Brand />
        <span>{t("Local only")}</span>
      </header>

      <DisplayTools popup />
      <section className="popup-body space-y-3" aria-live="polite">
        {loadState.kind === "loading" && (
          <p className="rounded-md border border-slate-200 bg-white p-3 text-xs text-slate-600">
            {t("Checking the extension...")}
          </p>
        )}

        {loadState.kind === "error" && (
          <div
            role="alert"
            className="rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900"
          >
            <p className="font-medium">{t("Cannot reach the extension")}</p>
            <p className="mt-1 text-amber-800">{t(loadState.message)}</p>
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
  readonly actionFeedback: string | number | null;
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
  const data = useHistory();
  const { history } = data;
  const fields = history?.events.filter((e) => e.pageOrigin === currentOrigin);
  const latest = fields ? (fields.at(-1) ?? null) : summary.latestOriginEvent;
  const originCount =
    history && fields
      ? fields.length +
        history.networkEvents.filter((e) => e.pageOrigin === currentOrigin)
          .length
      : summary.originEventCount;
  const totalCount = history
    ? history.events.length + history.networkEvents.length
    : summary.totalEventCount;
  const droppedCount = history
    ? history.droppedEventCount + history.droppedNetworkEventCount
    : summary.droppedEventCount;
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
          {t(actionError)}
        </div>
      )}

      {actionFeedback !== null && (
        <div
          role="status"
          className="rounded-md border border-slate-200 bg-white p-2.5 text-xs text-slate-700"
        >
          {typeof actionFeedback === "string"
            ? t(actionFeedback)
            : language() === "en"
              ? `Cleared ${String(actionFeedback)} event${actionFeedback === 1 ? "" : "s"}.`
              : t("Cleared") + " · " + String(actionFeedback)}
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
        <dl className="mt-2">
          <dt className="sr-only">{t("Website")}</dt>{" "}
          <dd
            data-testid="current-origin"
            className="break-all text-base font-semibold text-slate-900"
          >
            {activeTab.incognito
              ? t("Disabled (Incognito)")
              : (currentOrigin ?? t("Unavailable on this page"))}
          </dd>
        </dl>
        <p className="mt-1.5 leading-relaxed">
          {describeStatusDetail(activeTab, summary)}
        </p>
      </div>

      {isOriginEligible && tabId !== null && (
        <>
          {" "}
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
              {t("Activate on this tab")}
            </button>
          )}
        </>
      )}
      <SitePanel data={data} origin={currentOrigin} tabId={tabId} />
      <details className="extra">
        <summary>{t("Settings and history")}</summary>
        <AlertSetting />
        <dl className="divide-y divide-slate-200 rounded-md border border-slate-200 bg-white text-xs">
          <div className="flex items-center justify-between gap-2 px-3 py-2">
            <dt className="text-slate-600">{t("Actions on this site")}</dt>
            <dd
              data-testid="origin-event-count"
              className="font-medium text-slate-900"
            >
              {originCount}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-2 px-3 py-2">
            <dt className="text-slate-600">{t("Total local events")}</dt>
            <dd
              data-testid="total-event-count"
              className="font-medium text-slate-900"
            >
              {totalCount}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-2 px-3 py-2">
            <dt className="text-slate-600">{t("Missed actions")}</dt>
            <dd
              data-testid="dropped-event-count"
              className="font-medium text-slate-900"
            >
              {droppedCount}
            </dd>
          </div>
          {latest !== null && (
            <div className="flex items-center justify-between gap-2 px-3 py-2">
              <dt className="text-slate-600">{t("Last action")}</dt>
              <dd className="font-mono text-slate-800">
                {fieldAction(latest)}
              </dd>
            </div>
          )}
          <div className="flex items-center justify-between gap-2 px-3 py-2">
            <dt className="text-slate-600">{t("Extension")}</dt>
            <dd className="font-medium text-slate-900">
              {t("Connected (v")}
              {extensionStatus.extensionVersion})
            </dd>
          </div>
        </dl>

        {isOriginEligible && tabId !== null && (
          <div className="space-y-2 rounded-md border border-slate-200 bg-white p-3 text-xs">
            <p className="font-medium text-slate-800">{t("Site access")}</p>

            {summary.siteAccessMode === "persistent_origin" ? (
              <button
                type="button"
                disabled={busyAction}
                onClick={() => {
                  onRevokePersistent(currentOrigin, tabId);
                }}
                className="w-full rounded border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50"
              >
                {t("Remove always-on access")}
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
                {t("Always monitor this site")}
              </button>
            ) : (
              <p className="rounded bg-slate-100 px-2.5 py-2 text-slate-700">
                {t(
                  "For this site, you need to turn on monitoring in each tab.",
                )}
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
              {isOriginPaused ? t("Resume this site") : t("Pause this site")}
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
              ? t("Pause all monitoring")
              : t("Resume all monitoring")}
          </button>

          {confirmClear === "none" ? (
            <div className="flex gap-2">
              {currentOrigin !== null && (
                <button
                  type="button"
                  disabled={busyAction || originCount === 0}
                  onClick={() => {
                    onRequestClear("origin");
                  }}
                  className="flex-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50"
                >
                  {t("Clear site history")}
                </button>
              )}
              <button
                type="button"
                disabled={busyAction || totalCount === 0}
                onClick={() => {
                  onRequestClear("all");
                }}
                className="flex-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50"
              >
                {t("Clear all history")}
              </button>
            </div>
          ) : (
            <div
              role="group"
              aria-label={t("Confirm history deletion")}
              className="space-y-2 rounded border border-amber-300 bg-amber-50 p-2.5"
            >
              <p className="font-medium text-amber-900">
                {confirmClear === "origin"
                  ? t("Delete history for this site?")
                  : t("Delete history for all sites?")}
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
                  {t("Confirm clear")}
                </button>
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={onCancelClear}
                  className="flex-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50"
                >
                  {t("Cancel")}
                </button>
              </div>
            </div>
          )}
        </div>

        <p className="rounded-md border border-slate-200 bg-slate-100 p-2.5 text-xs leading-relaxed text-slate-700">
          {t(
            "We check recent email, phone and card entries for 15 seconds. We skip password fields and never save what you type.",
          )}
        </p>
      </details>
    </>
  );
}
