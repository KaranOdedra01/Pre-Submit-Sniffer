import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Learning } from "../extension/src/learning";
import { setLanguage, t } from "../extension/src/i18n";

afterEach(() => {
  cleanup();
  setLanguage("en");
});

it.each(["en", "hi", "gu"])(
  "allows a fresh perfect run after retries in %s",
  (lang) => {
    // jsdom lacks the native modal lifecycle. Chrome tests cover Escape and focus.
    HTMLDialogElement.prototype.showModal = function () {
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function () {
      this.open = false;
    };
    setLanguage(lang);
    const close = vi.fn();
    render(<Learning close={close} />);
    function click(label: string) {
      fireEvent.click(screen.getByText(t(label)));
    }
    for (const retry of [true, false]) {
      for (const [index, correct] of [1, 0, 0, 1].entries()) {
        click("Reveal the clue");
        const buttons = screen.getByRole("group").querySelectorAll("button");
        if (retry) {
          fireEvent.click(buttons.item(1 - correct));
          fireEvent.click(buttons.item(1 - correct));
          expect(screen.getByRole("status")).toHaveTextContent(t("Look again"));
          expect(screen.queryByText(t("Next"))).toBeNull();
        }
        fireEvent.click(buttons.item(correct));
        expect(buttons.item(1 - correct)).toBeDisabled();
        expect(screen.getByRole("status")).toHaveTextContent(t("Correct"));
        click(index === 3 ? "See results" : "Next");
      }
      expect(
        screen.getByText(new RegExp(t("Right on the first try"))),
      ).toHaveTextContent(retry ? "0 / 4" : "4 / 4");
      if (retry) click("Practice again");
    }
    expect(screen.queryByText(t("Review these lessons"))).toBeNull();
    click("Close");
    expect(close).toHaveBeenCalledOnce();
  },
);
