import { useState } from "react";
import { language, t } from "./i18n";
import { languageOf } from "./shared/language";

export function LanguagePicker() {
  const [failed, setFailed] = useState(false);
  return (
    <label className="language-picker">
      <span className="sr-only">{t("Language")}</span>
      <select
        value={language()}
        onChange={(e) => {
          const value = languageOf(e.target.value);
          void chrome.storage.local.set({ "ui-language": value }).then(
            () => {
              setFailed(false);
            },
            () => {
              setFailed(true);
            },
          );
        }}
      >
        <option lang="en" value="en">
          English
        </option>
        <option lang="hi" value="hi">
          हिन्दी
        </option>
        <option lang="gu" value="gu">
          ગુજરાતી
        </option>
      </select>
      {failed && (
        <span role="alert">{t("Language preference could not be saved.")}</span>
      )}
    </label>
  );
}
