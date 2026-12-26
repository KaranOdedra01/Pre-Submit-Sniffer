import { afterEach, expect, it, vi } from "vitest";
import { createReadMonitor } from "../extension/src/instrumentation/read-monitor";
function setup() {
  const field = document.createElement("input");
  field.type = "email";
  const form = document.createElement("form");
  document.body.append(form);
  form.append(field);
  const report = vi.fn();
  field.addEventListener("pss:read", report);
  return { field, form, report, monitor: createReadMonitor() };
}
afterEach(() => {
  document.body.replaceChildren();
});
it("preserves reads and writes and sends only one empty signal", async () => {
  const { field, monitor, report } = setup();
  monitor.watch(field, Date.now() + 15000);
  field.value = "test@example.invalid";
  expect(report).not.toHaveBeenCalled();
  expect(field.value).toBe("test@example.invalid");
  expect(field.value).toBe("test@example.invalid");
  await Promise.resolve();
  expect(report).toHaveBeenCalledTimes(1);
  expect(report.mock.calls[0]?.[0]).not.toHaveProperty("detail");
  expect(Object.hasOwn(field, "value")).toBe(false);
});
it("leaves passwords and custom accessors untouched", () => {
  const { field, monitor } = setup();
  field.type = "password";
  monitor.watch(field, Date.now() + 1000);
  expect(Object.hasOwn(field, "value")).toBe(false);
  field.type = "tel";
  const get = vi.fn(() => "synthetic");
  Object.defineProperty(field, "value", { get, configurable: true });
  monitor.watch(field, Date.now() + 1000);
  expect(get).not.toHaveBeenCalled();
  expect(field.value).toBe("synthetic");
  expect(get).toHaveBeenCalledTimes(1);
});
it.each(["expire", "submit", "remove", "dispose", "password"])(
  "stops reporting on %s",
  async (action) => {
    const { field, monitor, form, report } = setup();
    monitor.watch(field, action === "expire" ? 0 : Date.now() + 1000);
    if (action === "submit") monitor.prune(form);
    if (action === "dispose") monitor.clear();
    if (action === "remove") field.remove();
    if (action === "password") field.type = "password";
    monitor.prune();
    expect(Object.hasOwn(field, "value")).toBe(false);
    await Promise.resolve();
    expect(report).not.toHaveBeenCalled();
  },
);
it("prunes only reads belonging to the submitted form", async () => {
  const { field, monitor, form, report } = setup();
  const standalone = document.createElement("input");
  const other = document.createElement("form");
  const otherField = document.createElement("input");
  other.append(otherField);
  document.body.append(standalone, other);
  for (const input of [field, standalone, otherField]) {
    input.addEventListener("pss:read", report);
    monitor.watch(input, Date.now() + 1000);
  }
  monitor.prune(form);
  expect(Object.hasOwn(field, "value")).toBe(false);
  expect(standalone.value).toBe("");
  expect(otherField.value).toBe("");
  await Promise.resolve();
  expect(report).toHaveBeenCalledTimes(2);
});
it("keeps a page replacement on teardown", () => {
  const { field, monitor } = setup();
  monitor.watch(field, Date.now() + 1000);
  Object.defineProperty(field, "value", { get: () => "replacement" });
  monitor.clear();
  expect(field.value).toBe("replacement");
});
