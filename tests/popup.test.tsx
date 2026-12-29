import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../extension/src/popup/App.js";
import type {
  ExtensionRuntimeRequest,
  ExtensionStatusSnapshot,
  MonitoringRuntimeRequest,
  MonitoringStateSummary,
} from "../extension/src/shared/types.js";

function makeExtensionStatus(): ExtensionStatusSnapshot {
  return {
    ok: true,
    extensionName: "Pre-Submit Sniffer",
    extensionVersion: "0.1.0",
    serviceWorkerStartedAt: 1_700_000_000_000,
    permissionsDeclared: ["activeTab", "scripting", "storage"],
  };
}

function makeSummary(
  overrides: Partial<MonitoringStateSummary> = {},
): MonitoringStateSummary {
  return {
    globalEnabled: true,
    status: "paused",
    siteAccessMode: "none",
    currentOrigin: "https://example.com",
    totalEventCount: 3,
    originEventCount: 2,
    droppedEventCount: 1,
    latestOriginEvent: {
      eventId: "evt_00000001",
      schemaVersion: 1,
      fieldId: "f_99",
      controlKind: "input",
      fieldType: "email",
      sensitivityHint: "email",
      eventType: "blur",
      inShadowDom: false,
      timestamp: 1_700_000_000_100,
      sequence: 1,
      tabId: 10,
      frameId: 0,
      pageOrigin: "https://example.com",
    },
    pausedOrigins: [],
    authorizedOrigins: [],
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
  delete (globalThis as { chrome?: unknown }).chrome;
  vi.useRealTimers();
});

describe("M1 WS4 Popup Controls and Privacy", () => {
  const tab = { tabId: 10, incognito: false, pageOrigin: "https://example.com" };
  const state = (summary: MonitoringStateSummary) => ({ ok: true, kind: "MONITORING_STATE", summary });

  it("redacts unknown runtime errors and retries without activating or requesting access", async () => {
    let failed = true;
    const permission = vi.fn(() => Promise.resolve(true));
    const messages: string[] = [];
    render(<App getActiveTab={() => Promise.resolve(tab)} requestOriginPermission={permission}
      sendMessage={req => {
        messages.push(req.type);
        if (failed) return Promise.reject(new Error("https://example.com/private?token=synthetic"));
        return Promise.resolve(req.type === "GET_EXTENSION_STATUS" ? makeExtensionStatus() : state(makeSummary()));
      }} />);
    expect(await screen.findByRole("alert")).not.toHaveTextContent(/private|token|synthetic/);
    failed = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByText("Not started");
    expect(messages).toEqual(["GET_EXTENSION_STATUS", "GET_EXTENSION_STATUS", "GET_MONITORING_STATE"]);
    expect(permission).not.toHaveBeenCalled();
  });

  it("checks the current tab again and suppresses activation and health when globally paused", async () => {
    const health = vi.fn(() => Promise.resolve("Page hooks reported ready"));
    (globalThis as {chrome?: unknown}).chrome = { tabs: {sendMessage: health} };
    let paused = true;
    render(<App getActiveTab={() => Promise.resolve(tab)}
      sendMessage={req => Promise.resolve(req.type === "GET_EXTENSION_STATUS" ? makeExtensionStatus()
        : state(makeSummary({ globalEnabled: !paused })))} />);
    await screen.findByText("Monitoring Paused");
    expect(screen.queryByText("Activate on this tab")).toBeNull();
    expect(screen.getByText("Open dashboard")).toHaveAttribute("href", "dashboard.html#tab=10");
    paused = false;
    fireEvent.click(screen.getByText("Check tab status"));
    expect(await screen.findByText("Activate on this tab")).toBeVisible();
    expect(health).not.toHaveBeenCalled();
  });

  it("waits for readiness after a persistent grant without repeating the permission request", async () => {
    let synced = false;
    let ready = false;
    const permission = vi.fn(() => Promise.resolve(true));
    render(<App getActiveTab={() => Promise.resolve(tab)}
      requestOriginPermission={permission}
      sendMessage={req => {
        if (req.type === "GET_EXTENSION_STATUS") return Promise.resolve(makeExtensionStatus());
        if (req.type === "SYNC_ORIGIN_PERMISSIONS") {
          synced = true;
          return Promise.resolve({ ok: true, kind: "PERMISSIONS_SYNCED", authorizedOrigins: [tab.pageOrigin] });
        }
        return Promise.resolve(state(synced ? makeSummary({
          siteAccessMode: "persistent_origin", status: ready ? "active" : "unavailable",
          authorizedOrigins: [tab.pageOrigin],
        }) : makeSummary()));
      }} />);
    fireEvent.click(await screen.findByText("Always monitor this site"));
    await screen.findByText("Monitoring Unavailable");
    expect(screen.queryByText("Monitoring Active")).toBeNull();
    ready = true;
    expect(await screen.findByText("Monitoring Active")).toBeVisible();
    expect(permission).toHaveBeenCalledTimes(1);
  });

  it("does not announce activation success for a changed origin", async () => {
    let activated = false;
    render(<App getActiveTab={() => Promise.resolve(tab)} sendMessage={req => {
      if (req.type === "GET_EXTENSION_STATUS") return Promise.resolve(makeExtensionStatus());
      if (req.type === "ACTIVATE_TAB_MONITORING") {
        activated = true;
        return Promise.resolve({ ok: true, kind: "TAB_ACTIVATED", tabId: 10,
          pageOrigin: tab.pageOrigin, siteAccessMode: "active_tab_temporary" });
      }
      return Promise.resolve(state(activated ? makeSummary({ status: "active",
        currentOrigin: "https://other.invalid", siteAccessMode: "active_tab_temporary" }) : makeSummary()));
    }} />);
    fireEvent.click(await screen.findByText("Activate on this tab"));
    expect(await screen.findByRole("alert")).toHaveTextContent("The page changed");
    expect(screen.queryByText("Monitoring is on for this tab.")).toBeNull();
  });

  it.each([
    ["Queue full, attempts omitted", "High traffic."],
    ["Coverage reduced:fetch,sendBeacon,websocket", "fetch, sendBeacon, WebSocket"],
    ["Coverage reduced:xhr,unexpected synthetic", "No response from request checks."],
    ["Coverage reduced", "Some request checks stopped."],
    ["Recording unavailable", "Recording failed."],
    ["unexpected synthetic value", "No response from request checks."],
  ])("explains request health for %s without displaying raw replies", async (response, message) => {
    const health = vi.fn(() => Promise.resolve(response));
    (globalThis as {chrome?: unknown}).chrome = { tabs: {sendMessage: health} };
    render(<App getActiveTab={() => Promise.resolve(tab)}
      sendMessage={req => Promise.resolve(req.type === "GET_EXTENSION_STATUS" ? makeExtensionStatus()
        : state(makeSummary({status: "active", siteAccessMode: "active_tab_temporary"})))} />);
    await screen.findByText(message, {exact: false});
    expect(health).toHaveBeenCalledWith(10, "PSS_HEALTH", {frameId: 0});
    expect(screen.queryByText(/unexpected synthetic/)).not.toBeInTheDocument();
  });

  it("renders monitoring status, normalized origin, counts, and never displays safe badge or raw field IDs", async () => {
    const requestPermissionSpy = vi.fn(() => Promise.resolve(true));

    const sendMessage = vi.fn(
      (req: ExtensionRuntimeRequest | MonitoringRuntimeRequest) => {
        if (req.type === "GET_EXTENSION_STATUS") {
          return Promise.resolve(makeExtensionStatus());
        }
        if (req.type === "GET_MONITORING_STATE") {
          return Promise.resolve({
            ok: true,
            kind: "MONITORING_STATE",
            summary: makeSummary(),
          });
        }
        return Promise.reject(new Error("Unexpected request"));
      },
    );

    render(
      <App
        sendMessage={sendMessage}
        getActiveTab={() =>
          Promise.resolve({
            tabId: 10,
            incognito: false,
            pageOrigin: "https://example.com",
          })
        }
        requestOriginPermission={requestPermissionSpy}
      />,
    );

    expect(screen.getByText("Checking the extension...")).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText("Not started")).toBeInTheDocument();
    });

    expect(screen.getByTestId("current-origin")).toHaveTextContent(
      "https://example.com",
    );
    expect(screen.getByTestId("origin-event-count")).toHaveTextContent("2");
    expect(screen.getByTestId("total-event-count")).toHaveTextContent("3");
    expect(screen.getByTestId("dropped-event-count")).toHaveTextContent("1");
    expect(screen.getByText("You left the email field")).toBeInTheDocument();
    expect(screen.queryByText(/safe/i)).not.toBeInTheDocument();
    expect(screen.queryByText("f_99")).not.toBeInTheDocument();
    // Persistent permission is NEVER requested automatically on popup mount
    expect(requestPermissionSpy).not.toHaveBeenCalled();
  });

  it("activates temporary monitoring on the active tab on click and handles action errors safely", async () => {
    let summary = makeSummary({
      status: "paused",
      siteAccessMode: "none",
    });

    const sendMessage = vi.fn(
      (req: ExtensionRuntimeRequest | MonitoringRuntimeRequest) => {
        if (req.type === "GET_EXTENSION_STATUS") {
          return Promise.resolve(makeExtensionStatus());
        }
        if (req.type === "GET_MONITORING_STATE") {
          return Promise.resolve({
            ok: true,
            kind: "MONITORING_STATE",
            summary,
          });
        }
        if (req.type === "ACTIVATE_TAB_MONITORING") {
          expect(req.tabId).toBe(10);
          summary = makeSummary({
            status: "active",
            siteAccessMode: "active_tab_temporary",
          });
          return Promise.resolve({
            ok: true,
            kind: "TAB_ACTIVATED",
            tabId: 10,
            pageOrigin: "https://example.com",
            siteAccessMode: "active_tab_temporary",
          });
        }
        return Promise.reject(new Error("Unexpected"));
      },
    );

    render(
      <App
        sendMessage={sendMessage}
        getActiveTab={() =>
          Promise.resolve({
            tabId: 10,
            incognito: false,
            pageOrigin: "https://example.com",
          })
        }
      />,
    );

    const activateBtn = await screen.findByRole("button", {
      name: "Activate on this tab",
    });
    fireEvent.click(activateBtn);

    await waitFor(() => {
      expect(screen.getByText("Monitoring Active")).toBeInTheDocument();
    });
    expect(screen.getByText("Temporary tab access")).toBeInTheDocument();
    expect(
      screen.getByText("Monitoring is on for this tab."),
    ).toBeInTheDocument();
  });

  it("withholds active feedback while readiness is unavailable and confirms via session listener or bounded polling", async () => {
    vi.useFakeTimers();

    // Case A: delayed readiness transitions from unavailable -> active via session change listener
    let summary = makeSummary({
      status: "paused",
      siteAccessMode: "none",
    });
    const sessionListeners: Array<() => void> = [];
    const unsubscribeSpy = vi.fn();

    const sendMessage = vi.fn(
      (req: ExtensionRuntimeRequest | MonitoringRuntimeRequest) => {
        if (req.type === "GET_EXTENSION_STATUS") {
          return Promise.resolve(makeExtensionStatus());
        }
        if (req.type === "GET_MONITORING_STATE") {
          return Promise.resolve({
            ok: true,
            kind: "MONITORING_STATE",
            summary,
          });
        }
        if (req.type === "ACTIVATE_TAB_MONITORING") {
          summary = makeSummary({
            status: "unavailable",
            siteAccessMode: "active_tab_temporary",
          });
          return Promise.resolve({
            ok: true,
            kind: "TAB_ACTIVATED",
            tabId: 10,
            pageOrigin: "https://example.com",
            siteAccessMode: "active_tab_temporary",
          });
        }
        return Promise.reject(new Error("Unexpected"));
      },
    );

    render(
      <App
        sendMessage={sendMessage}
        getActiveTab={() =>
          Promise.resolve({
            tabId: 10,
            incognito: false,
            pageOrigin: "https://example.com",
          })
        }
        subscribeSessionChanges={(listener) => {
          sessionListeners.push(listener);
          return unsubscribeSpy;
        }}
      />,
    );

    await vi.waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Activate on this tab" }),
      ).toBeInTheDocument();
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Activate on this tab" }),
    );

    await vi.waitFor(() => {
      expect(
        screen.getByText(
          "Temporary tab authorization granted. Waiting for page monitor readiness...",
        ),
      ).toBeInTheDocument();
    });
    expect(screen.getByText("Monitoring Unavailable")).toBeInTheDocument();
    expect(
      screen.queryByText("Monitoring is on for this tab."),
    ).not.toBeInTheDocument();

    // Readiness completes in service worker -> session storage notifies popup immediately
    summary = makeSummary({
      status: "active",
      siteAccessMode: "active_tab_temporary",
    });
    for (const listener of sessionListeners) {
      listener();
    }

    await vi.waitFor(() => {
      expect(screen.getByText("Monitoring Active")).toBeInTheDocument();
    });
    expect(
      screen.getByText("Monitoring is on for this tab."),
    ).toBeInTheDocument();
    expect(unsubscribeSpy).toHaveBeenCalledTimes(1);

    cleanup();

    // Case B: remains unavailable through all 10 bounded polls -> stops polling and never claims activation
    let stuckSummary = makeSummary({
      status: "paused",
      siteAccessMode: "none",
    });
    let stateQueryCount = 0;
    const stuckUnsubscribe = vi.fn();

    render(
      <App
        sendMessage={(req) => {
          if (req.type === "GET_EXTENSION_STATUS") {
            return Promise.resolve(makeExtensionStatus());
          }
          if (req.type === "GET_MONITORING_STATE") {
            stateQueryCount += 1;
            return Promise.resolve({
              ok: true,
              kind: "MONITORING_STATE",
              summary: stuckSummary,
            });
          }
          if (req.type === "ACTIVATE_TAB_MONITORING") {
            stuckSummary = makeSummary({
              status: "unavailable",
              siteAccessMode: "active_tab_temporary",
            });
            return Promise.resolve({
              ok: true,
              kind: "TAB_ACTIVATED",
              tabId: 10,
              pageOrigin: "https://example.com",
              siteAccessMode: "active_tab_temporary",
            });
          }
          return Promise.reject(new Error("Unexpected"));
        }}
        getActiveTab={() =>
          Promise.resolve({
            tabId: 10,
            incognito: false,
            pageOrigin: "https://example.com",
          })
        }
        subscribeSessionChanges={() => stuckUnsubscribe}
      />,
    );

    await vi.waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Activate on this tab" }),
      ).toBeInTheDocument();
    });

    fireEvent.click(
      screen.getByRole("button", { name: "Activate on this tab" }),
    );

    await vi.waitFor(() => {
      expect(screen.getByText("Monitoring Unavailable")).toBeInTheDocument();
    });

    await vi.advanceTimersByTimeAsync(1_500);

    expect(
      screen.queryByText("Monitoring is on for this tab."),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(
      /Monitoring did not start/i,
    );
    expect(stuckUnsubscribe).toHaveBeenCalledTimes(1);

    const countAtBudgetEnd = stateQueryCount;
    await vi.advanceTimersByTimeAsync(2_000);
    expect(stateQueryCount).toBe(countAtBudgetEnd);
  });

  it.each(["active", "unavailable"] as const)("reports persistent grant readiness (%s), denial and revocation", async (readiness) => {
    let currentSummary = makeSummary({
      status: "paused",
      siteAccessMode: "none",
    });
    const requestOriginPermission = vi
      .fn<(_pattern: string) => Promise<boolean>>()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    const removeOriginPermission = vi.fn(() => Promise.resolve(readiness === "active"));

    const sendMessage = vi.fn(
      (req: ExtensionRuntimeRequest | MonitoringRuntimeRequest) => {
        if (req.type === "GET_EXTENSION_STATUS") {
          return Promise.resolve(makeExtensionStatus());
        }
        if (req.type === "GET_MONITORING_STATE") {
          return Promise.resolve({
            ok: true,
            kind: "MONITORING_STATE",
            summary: currentSummary,
          });
        }
        if (req.type === "SYNC_ORIGIN_PERMISSIONS") {
          const isRevoking =
            currentSummary.siteAccessMode === "persistent_origin";
          currentSummary = isRevoking
            ? makeSummary({
                status: "paused",
                siteAccessMode: "none",
                authorizedOrigins: [],
              })
            : makeSummary({
                status: readiness,
                siteAccessMode: "persistent_origin",
                authorizedOrigins: ["https://example.com"],
              });
          return Promise.resolve({
            ok: true,
            kind: "PERMISSIONS_SYNCED",
            authorizedOrigins: currentSummary.authorizedOrigins,
          });
        }
        return Promise.reject(new Error("Unexpected"));
      },
    );

    render(
      <App
        sendMessage={sendMessage}
        getActiveTab={() =>
          Promise.resolve({
            tabId: 10,
            incognito: false,
            pageOrigin: "https://example.com",
          })
        }
        requestOriginPermission={requestOriginPermission}
        removeOriginPermission={removeOriginPermission}
      />,
    );

    const alwaysBtn = await screen.findByRole("button", {
      name: "Always monitor this site",
    });

    // Denial case: does NOT sync permissions
    expect(screen.getByText("https://example.com/*")).toBeInTheDocument();
    fireEvent.click(alwaysBtn);
    await waitFor(() => {
      expect(
        screen.getByText("Chrome did not give access to this site."),
      ).toBeInTheDocument();
    });
    expect(requestOriginPermission).toHaveBeenCalledWith(
      "https://example.com/*",
    );
    expect(screen.getByText(/still use temporary tab access/)).toBeInTheDocument();
    expect(sendMessage).not.toHaveBeenCalledWith({
      type: "SYNC_ORIGIN_PERMISSIONS",
    });

    // Grant case: syncs permissions and refreshes state
    fireEvent.click(alwaysBtn);
    expect(await screen.findByText(readiness === "active" ? "Monitoring is on for this site."
      : "Access granted. Check the site status before relying on monitoring.")).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText("Always allowed")).toBeInTheDocument();
    });
    expect(
      screen.getByRole("button", { name: "Remove always-on access" }),
    ).toBeInTheDocument();

    // Revoke case
    fireEvent.click(
      screen.getByRole("button", { name: "Remove always-on access" }),
    );
    await waitFor(() => {
      expect(screen.getByText(readiness === "active" ? "Always-on access removed."
        : "Could not confirm removal of site access.")).toBeInTheDocument();
    });
    expect(removeOriginPermission).toHaveBeenCalledWith(
      "https://example.com/*",
    );

    cleanup();

    // Non-default-port origin disables persistent button with explicit message
    const portSendMessage = vi.fn(
      (req: ExtensionRuntimeRequest | MonitoringRuntimeRequest) => {
        if (req.type === "GET_EXTENSION_STATUS") {
          return Promise.resolve(makeExtensionStatus());
        }
        return Promise.resolve({
          ok: true,
          kind: "MONITORING_STATE",
          summary: makeSummary({
            currentOrigin: "http://localhost:3000",
            status: "paused",
            siteAccessMode: "none",
          }),
        });
      },
    );

    render(
      <App
        sendMessage={portSendMessage}
        getActiveTab={() =>
          Promise.resolve({
            tabId: 12,
            incognito: false,
            pageOrigin: "http://localhost:3000",
          })
        }
      />,
    );

    expect(
      await screen.findByText(/turn on monitoring in each tab/i),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Activate on this tab" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Always monitor this site" }),
    ).not.toBeInTheDocument();
  });

  it("supports per-origin and global pause/unpause plus confirmed history clearing", async () => {
    let summary = makeSummary({
      status: "active",
      siteAccessMode: "persistent_origin",
      authorizedOrigins: ["https://example.com"],
    });

    const sendMessage = vi.fn(
      (req: ExtensionRuntimeRequest | MonitoringRuntimeRequest) => {
        if (req.type === "GET_EXTENSION_STATUS") {
          return Promise.resolve(makeExtensionStatus());
        }
        if (req.type === "GET_MONITORING_STATE") {
          return Promise.resolve({
            ok: true,
            kind: "MONITORING_STATE",
            summary,
          });
        }
        if (req.type === "SET_ORIGIN_PAUSED") {
          summary = makeSummary({
            ...summary,
            status: req.paused ? "paused" : "active",
            pausedOrigins: req.paused ? [req.pageOrigin] : [],
          });
          return Promise.resolve({
            ok: true,
            kind: "MONITORING_STATE",
            summary,
          });
        }
        if (req.type === "SET_GLOBAL_MONITORING") {
          summary = makeSummary({
            ...summary,
            globalEnabled: req.enabled,
            status: req.enabled ? "active" : "paused",
          });
          return Promise.resolve({
            ok: true,
            kind: "MONITORING_STATE",
            summary,
          });
        }
        if (req.type === "CLEAR_MONITORING_HISTORY") {
          if (req.scope === "origin") {
            summary = makeSummary({
              ...summary,
              originEventCount: 0,
              totalEventCount: 1,
              latestOriginEvent: null,
            });
            return Promise.resolve({
              ok: true,
              kind: "HISTORY_CLEARED",
              removedCount: 2,
            });
          }
          summary = makeSummary({
            ...summary,
            originEventCount: 0,
            totalEventCount: 0,
            droppedEventCount: 0,
            latestOriginEvent: null,
          });
          return Promise.resolve({
            ok: true,
            kind: "HISTORY_CLEARED",
            removedCount: 1,
          });
        }
        return Promise.reject(new Error("Unexpected"));
      },
    );

    render(
      <App
        sendMessage={sendMessage}
        getActiveTab={() =>
          Promise.resolve({
            tabId: 10,
            incognito: false,
            pageOrigin: "https://example.com",
          })
        }
      />,
    );

    // Pause then resume origin
    fireEvent.click(
      await screen.findByRole("button", { name: "Pause this site" }),
    );
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Resume this site" }),
      ).toBeInTheDocument();
    });
    expect(screen.getByText("Monitoring Paused")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Resume this site" }));
    await waitFor(() => {
      expect(screen.getByText("Monitoring Active")).toBeInTheDocument();
    });

    // Global pause then resume
    fireEvent.click(
      screen.getByRole("button", { name: "Pause all monitoring" }),
    );
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Resume all monitoring" }),
      ).toBeInTheDocument();
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Resume all monitoring" }),
    );
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Pause all monitoring" }),
      ).toBeInTheDocument();
    });

    // Cancel confirmation leaves counts unchanged
    fireEvent.click(screen.getByRole("button", { name: "Clear site history" }));
    expect(
      screen.getByRole("group", { name: "Confirm history deletion" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByTestId("origin-event-count")).toHaveTextContent("2");
    expect(sendMessage).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: "CLEAR_MONITORING_HISTORY" }),
    );

    // Confirm origin clear then confirm all clear
    fireEvent.click(screen.getByRole("button", { name: "Clear site history" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm clear" }));
    await waitFor(() => {
      expect(screen.getByTestId("origin-event-count")).toHaveTextContent("0");
    });
    expect(screen.getByText("Cleared 2 events.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Clear all history" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm clear" }));
    await waitFor(() => {
      expect(screen.getByTestId("total-event-count")).toHaveTextContent("0");
    });
  });

  it("displays unavailable states cleanly for restricted pages and incognito without leaking sensitive URLs", async () => {
    const mockRuntimeSend = vi.fn((req: unknown) => {
      const typed = req as { type?: string };
      if (typed.type === "GET_EXTENSION_STATUS") {
        return Promise.resolve(makeExtensionStatus());
      }
      return Promise.resolve({
        ok: true,
        kind: "MONITORING_STATE",
        summary: makeSummary({
          currentOrigin: "https://example.com",
          originEventCount: 0,
          latestOriginEvent: null,
        }),
      });
    });

    (globalThis as { chrome?: unknown }).chrome = {
      runtime: { sendMessage: mockRuntimeSend },
      tabs: {
        query: () =>
          Promise.resolve([
            {
              id: 55,
              incognito: false,
              url: "https://user:secretpass@example.com/private/form?token=leak123#fragSecret",
            },
          ]),
      },
    };

    render(<App />);
    await waitFor(() => {
      expect(screen.getByTestId("current-origin")).toHaveTextContent(
        "https://example.com",
      );
    });
    const textDump = document.body.textContent;
    for (const forbidden of [
      "user",
      "secretpass",
      "/private/form",
      "token=leak123",
      "fragSecret",
    ]) {
      expect(textDump).not.toContain(forbidden);
    }

    cleanup();

    render(
      <App
        sendMessage={(req) =>
          req.type === "GET_EXTENSION_STATUS"
            ? Promise.resolve(makeExtensionStatus())
            : Promise.resolve({
                ok: true,
                kind: "MONITORING_STATE",
                summary: makeSummary({
                  currentOrigin: null,
                  status: "unavailable",
                  siteAccessMode: "none",
                  originEventCount: 0,
                  latestOriginEvent: null,
                }),
              })
        }
        getActiveTab={() =>
          Promise.resolve({ tabId: 88, incognito: true, pageOrigin: null })
        }
      />,
    );

    await waitFor(() => {
      expect(screen.getByText("Monitoring Unavailable")).toBeInTheDocument();
    });
    expect(screen.getByTestId("current-origin")).toHaveTextContent(
      "Disabled (Incognito)",
    );
    expect(
      screen.queryByRole("button", { name: "Activate on this tab" }),
    ).not.toBeInTheDocument();
  });

  it("shows honest error alerts when the service worker fails, returns malformed data, or rejects actions", async () => {
    render(
      <App
        sendMessage={() =>
          Promise.reject(new Error("Service worker asleep or unavailable"))
        }
      />,
    );
    const alert1 = await screen.findByRole("alert");
    expect(alert1).toHaveTextContent("Cannot reach the extension");
    expect(alert1).toHaveTextContent("Service worker asleep or unavailable");

    cleanup();

    render(<App sendMessage={() => Promise.resolve({ unexpected: true })} />);
    const alert2 = await screen.findByRole("alert");
    expect(alert2).toHaveTextContent(
      "Received an unexpected response from the service worker.",
    );

    cleanup();

    render(
      <App
        sendMessage={() =>
          Promise.resolve({
            ok: false,
            errorCode: "INTERNAL_ERROR",
            message: "Failed to gather extension status.",
          })
        }
      />,
    );
    const alert3 = await screen.findByRole("alert");
    expect(alert3).toHaveTextContent("Failed to gather extension status.");

    cleanup();

    render(<App />);
    const alert4 = await screen.findByRole("alert");
    expect(alert4).toHaveTextContent(
      "Chrome extension runtime API is unavailable.",
    );

    cleanup();

    render(
      <App
        sendMessage={(req) => {
          if (req.type === "GET_EXTENSION_STATUS") {
            return Promise.resolve(makeExtensionStatus());
          }
          if (req.type === "GET_MONITORING_STATE") {
            return Promise.resolve({
              ok: true,
              kind: "MONITORING_STATE",
              summary: makeSummary({
                status: "paused",
                siteAccessMode: "none",
              }),
            });
          }
          return Promise.resolve({
            ok: false,
            errorCode: "INVALID_REQUEST",
            message: "Target tab is not the active tab in the current window.",
          });
        }}
        getActiveTab={() =>
          Promise.resolve({
            tabId: 10,
            incognito: false,
            pageOrigin: "https://example.com",
          })
        }
      />,
    );

    fireEvent.click(
      await screen.findByRole("button", { name: "Activate on this tab" }),
    );
    const actionAlert = await screen.findByRole("alert");
    expect(actionAlert).toHaveTextContent(
      "Target tab is not the active tab in the current window.",
    );
  });

  it("includes droppedNetworkEventCount in Missed actions and skips PSS_HEALTH polling on unavailable pages", async () => {
    const tabsSendMessage = vi.fn(() => Promise.resolve("Page hooks reported ready"));
    const storageState = {
      schemaVersion: 1,
      globalEnabled: true,
      pausedOrigins: [],
      authorizedOrigins: [],
      retentionMs: 86400000,
      maxEvents: 500,
      events: [],
      droppedEventCount: 2,
      recordedLimitations: [],
      maxNetworkEvents: 500,
      networkEvents: [],
      droppedNetworkEventCount: 5,
    };

    (globalThis as { chrome?: unknown }).chrome = {
      runtime: {
        sendMessage: (req: { type?: string }) => {
          if (req.type === "PSS_HISTORY") {
            return Promise.resolve(storageState);
          }
          return Promise.resolve(true);
        },
      },
      storage: {
        session: {get: () => Promise.resolve({}), onChanged: {addListener: vi.fn(), removeListener: vi.fn()}},
        local: {
          get: () => Promise.resolve({}),
          onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
        },
      },
      tabs: {
        sendMessage: tabsSendMessage,
      },
    };

    render(
      <App
        sendMessage={(req) => {
          if (req.type === "GET_EXTENSION_STATUS") {
            return Promise.resolve(makeExtensionStatus());
          }
          return Promise.resolve({
            ok: true,
            kind: "MONITORING_STATE",
            summary: makeSummary({
              currentOrigin: null,
              status: "unavailable",
              siteAccessMode: "none",
              droppedEventCount: 2,
            }),
          });
        }}
        getActiveTab={() =>
          Promise.resolve({ tabId: 99, incognito: false, pageOrigin: null })
        }
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("dropped-event-count")).toHaveTextContent("7");
    });
    expect(tabsSendMessage).not.toHaveBeenCalled();
  });
});
