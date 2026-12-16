import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../extension/src/popup/App.js";

afterEach(() => {
  cleanup();
});

describe("M0 Popup App", () => {
  it("displays service worker status and honest M0 limitations", async () => {
    const sendMessage = () =>
      Promise.resolve({
        ok: true,
        extensionName: "Pre-Submit Sniffer",
        extensionVersion: "0.1.0",
        milestone: "M0",
        monitoringActive: false,
        serviceWorkerStartedAt: 1_700_000_000_000,
        permissionsDeclared: [],
      });

    render(<App sendMessage={sendMessage} />);

    expect(
      screen.getByText("Checking extension service worker status..."),
    ).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText("Connected")).toBeInTheDocument();
    });

    expect(screen.getByText("0.1.0")).toBeInTheDocument();
    expect(screen.getByText("Not active (M0)")).toBeInTheDocument();
    expect(screen.getByText("None")).toBeInTheDocument();
    expect(screen.queryByText(/safe/i)).not.toBeInTheDocument();
  });

  it("shows an error alert when the service worker fails or returns invalid data", async () => {
    const failingSendMessage = () =>
      Promise.reject(new Error("Service worker asleep or unavailable"));

    render(<App sendMessage={failingSendMessage} />);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Service worker unavailable");
    expect(alert).toHaveTextContent("Service worker asleep or unavailable");
  });

  it("shows an error alert on malformed runtime responses", async () => {
    const invalidResponseSendMessage = () =>
      Promise.resolve({ unexpected: true });

    render(<App sendMessage={invalidResponseSendMessage} />);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "Received an unexpected response from the service worker.",
    );
  });

  it("shows the returned error message when the service worker responds with ok: false", async () => {
    const errorResponseSendMessage = () =>
      Promise.resolve({
        ok: false,
        errorCode: "INTERNAL_ERROR",
        message: "Failed to gather extension status.",
      });

    render(<App sendMessage={errorResponseSendMessage} />);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Service worker unavailable");
    expect(alert).toHaveTextContent("Failed to gather extension status.");
  });

  it("shows an error alert when chrome.runtime is unavailable", async () => {
    render(<App />);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "Chrome extension runtime API is unavailable.",
    );
  });
});
