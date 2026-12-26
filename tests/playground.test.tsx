import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Playground } from "../extension/src/playground";
import { setLanguage, t } from "../extension/src/i18n";

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});
afterEach(() => {
  cleanup();
  setLanguage("en");
});

function click(label: string) {
  fireEvent.click(screen.getByRole("button", { name: t(label) }));
}

it.each(["en", "hi", "gu"])(
  "keeps decisions local to one Warn example in %s",
  (lang) => {
    setLanguage(lang);
    const close = vi.fn();
    render(<Playground close={close} />);
    expect(screen.getAllByRole("option")).toHaveLength(6);
    click("Warn");
    click("Add sample email");
    click("Simulate an early request");
    click("Cancel");
    expect(screen.getByText(t("The page reports a stop"))).toBeVisible();
    click("Monitor");
    click("Warn");
    click("Allow once");
    expect(screen.getByText(t("You allowed this attempt"))).toBeVisible();
    fireEvent.change(screen.getByRole("combobox"), {
      target: { value: "visit" },
    });
    expect(screen.getByText(t("Empty field"))).toBeVisible();
    click("Add sample email");
    click("Run example");
    expect(screen.getByText(t("No match found"))).toBeVisible();
    expect(screen.queryByText(t("Allow once"))).toBeNull();
    click("Close");
    expect(close).toHaveBeenCalledOnce();
  },
);
