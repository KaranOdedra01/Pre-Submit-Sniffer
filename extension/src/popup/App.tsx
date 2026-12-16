import { useEffect, useState } from "react";
import { getChromeRuntime } from "../shared/chrome-runtime.js";
import type {
  ExtensionRuntimeRequest,
  ExtensionStatusSnapshot,
} from "../shared/types.js";
import { isExtensionRuntimeResponse } from "../shared/validation.js";

export type SendRuntimeMessage = (
  request: ExtensionRuntimeRequest,
) => Promise<unknown>;

async function defaultSendRuntimeMessage(
  request: ExtensionRuntimeRequest,
): Promise<unknown> {
  const runtime = getChromeRuntime();
  if (!runtime) {
    throw new Error("Chrome extension runtime API is unavailable.");
  }
  return runtime.sendMessage(request);
}

type PopupState =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly status: ExtensionStatusSnapshot }
  | { readonly kind: "error"; readonly message: string };

export interface AppProps {
  readonly sendMessage?: SendRuntimeMessage;
}

export function App({ sendMessage = defaultSendRuntimeMessage }: AppProps) {
  const [state, setState] = useState<PopupState>({ kind: "loading" });

  useEffect(() => {
    let cancelled = false;

    async function loadStatus() {
      try {
        const rawResponse = await sendMessage({ type: "GET_EXTENSION_STATUS" });
        if (cancelled) {
          return;
        }
        if (!isExtensionRuntimeResponse(rawResponse)) {
          setState({
            kind: "error",
            message: "Received an unexpected response from the service worker.",
          });
          return;
        }
        if (!rawResponse.ok) {
          setState({
            kind: "error",
            message: rawResponse.message,
          });
          return;
        }
        setState({ kind: "ready", status: rawResponse });
      } catch (error: unknown) {
        if (cancelled) {
          return;
        }
        const message =
          error instanceof Error
            ? error.message
            : "Could not contact the extension service worker.";
        setState({ kind: "error", message });
      }
    }

    void loadStatus();

    return () => {
      cancelled = true;
    };
  }, [sendMessage]);

  return (
    <main className="w-[340px] p-4 text-sm text-slate-800">
      <header className="border-b border-slate-200 pb-3">
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-base font-semibold text-slate-900">
            Pre-Submit Sniffer
          </h1>
          <span className="rounded bg-slate-200 px-2 py-0.5 text-xs font-medium text-slate-700">
            M0 Foundation
          </span>
        </div>
        <p className="mt-1 text-xs text-slate-600">
          Your data shouldn&apos;t leave before you say so.
        </p>
      </header>

      <section className="mt-3 space-y-2.5" aria-live="polite">
        {state.kind === "loading" && (
          <p className="rounded-md border border-slate-200 bg-white p-3 text-xs text-slate-600">
            Checking extension service worker status...
          </p>
        )}

        {state.kind === "error" && (
          <div
            role="alert"
            className="rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900"
          >
            <p className="font-medium">Service worker unavailable</p>
            <p className="mt-1 text-amber-800">{state.message}</p>
          </div>
        )}

        {state.kind === "ready" && (
          <>
            <dl className="divide-y divide-slate-200 rounded-md border border-slate-200 bg-white text-xs">
              <div className="flex items-center justify-between px-3 py-2">
                <dt className="text-slate-600">Service worker</dt>
                <dd className="font-medium text-slate-900">Connected</dd>
              </div>
              <div className="flex items-center justify-between px-3 py-2">
                <dt className="text-slate-600">Version</dt>
                <dd className="font-mono text-slate-900">
                  {state.status.extensionVersion}
                </dd>
              </div>
              <div className="flex items-center justify-between px-3 py-2">
                <dt className="text-slate-600">Page monitoring</dt>
                <dd className="font-medium text-slate-700">
                  Not active (M0)
                </dd>
              </div>
              <div className="flex items-center justify-between px-3 py-2">
                <dt className="text-slate-600">Declared permissions</dt>
                <dd className="font-medium text-slate-900">
                  {state.status.permissionsDeclared.length === 0
                    ? "None"
                    : state.status.permissionsDeclared.join(", ")}
                </dd>
              </div>
            </dl>

            <p className="rounded-md border border-slate-200 bg-slate-100 p-2.5 text-xs leading-relaxed text-slate-700">
              This build establishes the Manifest V3 popup and service worker
              foundation only. Page field monitoring, network inspection, and
              blocking are not enabled yet.
            </p>
          </>
        )}
      </section>
    </main>
  );
}
