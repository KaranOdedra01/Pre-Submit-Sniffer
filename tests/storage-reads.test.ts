import { afterEach, expect, it, vi } from "vitest";
import { act, renderHook, cleanup } from "@testing-library/react";
import {
  policyKeys,
  sitePreferences,
  watchSetting,
} from "../extension/src/shared/storage-reads";
import {
  createDefaultMonitoringState,
  MONITORING_STORAGE_KEY,
} from "../extension/src/storage/monitoring-store";
import { useHistory } from "../extension/src/history";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const origin = "https://shop.example";
const rule = "fetch-rule:" + origin + "/https://stats.example";
const settings = {
  [rule]: "allow",
  ["protection:" + origin]: "warn",
  "fetch-rule:https://shop.example.invalid/https://stats.example": "cancel",
  "ui-dark": true,
  "ui-guided": true,
  "ui-language": { body: "unexpected" },
  "ui-large": "invalid",
  ["fetch-rule:" + origin + "/https://example.invalid/path?ignored"]: "allow",
  ["fetch-rule:" + origin + "/https://bad.example"]: { body: "unexpected" },
  [MONITORING_STORAGE_KEY]: createDefaultMonitoringState(),
};

it.each([true, false])(
  "scopes initial preference values to this origin, getKeys=%s",
  async (supported) => {
    const get = vi.fn((keys?: string[]) =>
      Promise.resolve(
        Object.fromEntries(
          Object.entries(settings).filter(([k]) => !keys || keys.includes(k)),
        ),
      ),
    );
    const area = {
      get,
      getKeys: supported
        ? () => Promise.resolve(Object.keys(settings))
        : undefined,
    } as unknown as chrome.storage.SessionStorageArea;
    expect(await policyKeys(area)).toHaveLength(5);
    expect(await sitePreferences(area, origin)).toEqual({
      [rule]: "allow",
      ["protection:" + origin]: "warn",
      "ui-dark": true,
    });
    if (supported) {
      expect(get).toHaveBeenCalledTimes(1);
      expect(get).toHaveBeenCalledWith([
        "protection:" + origin,
        "ui-language",
        "ui-dark",
        "ui-large",
        "ui-muteAlerts",
        rule,
        "fetch-rule:" + origin + "/https://example.invalid/path?ignored",
        "fetch-rule:" + origin + "/https://bad.example",
      ]);
    }
  },
);

function fixture() {
  const callbacks = new Set<
    (items: Record<string, chrome.storage.StorageChange>) => void
  >();
  const onChanged = {
    addListener: callbacks.add.bind(callbacks),
    removeListener: callbacks.delete.bind(callbacks),
  };
  const get = vi.fn(() => Promise.resolve({ [rule]: "allow" }));
  const sendMessage = vi.fn(() =>
    Promise.resolve(createDefaultMonitoringState()),
  );
  vi.stubGlobal("chrome", {
    storage: { session: { get, onChanged } },
    runtime: { sendMessage },
  });
  return {
    get,
    sendMessage,
    callbacks,
    emit: (key: string, value: unknown) => {
      for (const cb of callbacks) cb({ [key]: { newValue: value } });
    },
  };
}

it("does not replay an old rule after a newer change or reread it on unrelated activity", async () => {
  const { get, emit, callbacks } = fixture();
  const apply = vi.fn();
  const stop = watchSetting(rule, apply, vi.fn());
  emit(rule, "cancel");
  for (let i = 0; i < 100; i++) emit(MONITORING_STORAGE_KEY, i);
  await Promise.resolve();
  expect(apply.mock.calls).toEqual([["cancel"]]);
  expect(get).toHaveBeenCalledTimes(1);
  emit(rule, undefined);
  expect(apply).toHaveBeenLastCalledWith(undefined);
  stop();
  expect(callbacks.size).toBe(0);
});

it("coalesces 100 simultaneous history changes and ignores unrelated settings", async () => {
  vi.useFakeTimers();
  const { sendMessage, emit, callbacks } = fixture();
  const latest = { ...createDefaultMonitoringState(), droppedEventCount: 2 };
  sendMessage
    .mockResolvedValueOnce(createDefaultMonitoringState())
    .mockResolvedValueOnce(latest);
  const { result, unmount } = renderHook(useHistory);
  await act(async () => {
    for (let i = 0; i < 100; i++) emit(MONITORING_STORAGE_KEY, i);
    await vi.advanceTimersByTimeAsync(100);
  });
  expect(sendMessage).toHaveBeenCalledTimes(2);
  expect(result.current.history).toEqual(latest);
  emit("ui-dark", true);
  expect(sendMessage).toHaveBeenCalledTimes(2);
  unmount();
  expect(callbacks.size).toBe(0);
});

it("refreshes during continuous traffic and releases pending timers on unmount", async () => {
  vi.useFakeTimers();
  const { sendMessage, emit, callbacks } = fixture();
  const { unmount } = renderHook(useHistory);
  await act(async () => {
    for (let i = 0; i < 100; i++) {
      emit(MONITORING_STORAGE_KEY, i);
      await vi.advanceTimersByTimeAsync(10);
    }
  });
  expect(sendMessage).toHaveBeenCalledTimes(11);
  emit(MONITORING_STORAGE_KEY, 101);
  unmount();
  await vi.advanceTimersByTimeAsync(60000);
  expect(sendMessage).toHaveBeenCalledTimes(11);
  expect(callbacks.size).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});
