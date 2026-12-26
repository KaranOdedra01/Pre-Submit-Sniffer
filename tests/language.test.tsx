import { ExportReport } from "../extension/src/export-report";
import { afterEach, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import messages from "../extension/src/messages.json";
import common from "../extension/src/shared/alert-messages.json";
import { languageOf, translate } from "../extension/src/shared/language";
import { language, setLanguage, t } from "../extension/src/i18n";
import { LanguagePicker } from "../extension/src/language-picker";
import { Weekly } from "../extension/src/weekly";

afterEach(() => {
  cleanup();
  setLanguage("en");
});

it("falls back to English for invalid preferences and leaves addresses untouched", () => {
  for (const invalid of ["fr", "constructor", {}, null, undefined, 123])
    expect(languageOf(invalid)).toBe("en");
  setLanguage("hi");
  expect(t("https://example.invalid")).toBe("https://example.invalid");
  expect(t("__proto__")).toBe("__proto__");
  expect(t(" Language ")).toBe(" भाषा ");
  expect(translate(common, "gu", "Dismiss")).toBe("દૂર કરો");
});
it("provides both translations for every bundled label", () => {
  for (const [key, pair] of Object.entries({ ...common, ...messages })) {
    expect(pair.hi.trim(), key).not.toBe("");
    expect(pair.gu.trim(), key).not.toBe("");
    expect(translate({ ...common, ...messages }, "en", key)).toBe(key);
  }
});
it.each([
  ["hi", "भाषा", "साप्ताहिक गोपनीयता सारांश", "पहले जाँचें"],
  ["gu", "ભાષા", "સાપ્તાહિક ગોપનીયતા સારાંશ", "પહેલાં તપાસો"],
  ["en", "Language", "Weekly privacy summary", "Review first"],
])(
  "renders %s controls with stable language codes",
  (lang, label, heading, priority) => {
    setLanguage(lang);
    render(
      <>
        <LanguagePicker />
        <Weekly
          calls={[]}
          fields={[]}
          retentionMs={86400000}
          enableWeek={() => undefined}
          failed={false}
        />
      </>,
    );
    expect(screen.getByLabelText(label)).toHaveValue(lang);
    expect(screen.getByText(heading)).toBeVisible();
    expect(t("Review first")).toBe(priority);
    expect(language()).toBe(lang);
    expect(document.documentElement.lang).toBe(lang);
  },
);

it.each([
  ["en", "Download JSON"],
  ["hi", "JSON डाउनलोड करें"],
  ["gu", "JSON ડાઉનલોડ કરો"],
])("disables empty exports in %s", (lang, label) => {
  setLanguage(lang);
  render(
    <ExportReport
      events={[]}
      site=""
      filter="All"
      destination=""
      retentionMs={86400000}
      close={cleanup}
    />,
  );
  expect(screen.getByRole("button", { name: label })).toBeDisabled();
  expect(screen.getByRole("alert")).toHaveTextContent(t("No records"));
  expect(screen.getByText(t("Print / Save PDF"))).toBeDisabled();
});
