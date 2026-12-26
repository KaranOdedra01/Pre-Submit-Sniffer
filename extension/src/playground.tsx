import { useEffect, useRef, useState } from "react";
import { Icon, Route } from "./activity";
import { t } from "./i18n";
import { TrackerLabel } from "./tracker";

const shop = "https://shop.example";
const stats = "https://stats.example";
const tracker = "https://www.google-analytics.com";
const scenarios = [
  { id: "early", label: "Email before submit", target: stats },
  { id: "read", label: "Script reads email", target: null },
  { id: "visit", label: "Tracker counts a visit", target: tracker },
  { id: "match", label: "Email to a tracker", target: tracker },
  { id: "submit", label: "Email after submit", target: shop },
  { id: "unknown", label: "Unreadable request", target: stats },
] as const;
const modes = ["Monitor", "Warn", "Strict"] as const;
type Mode = (typeof modes)[number];
type Scenario = (typeof scenarios)[number];

function Outcome({ scenario, mode }: { scenario: Scenario; mode: Mode }) {
  const [choice, setChoice] = useState<"allow" | "cancel">();
  const { target, id } = scenario;
  if (!target)
    return (
      <div className="play-note">
        <strong>
          {t("A script read the email field. No request was seen.")}
        </strong>
        <p>
          {t(
            "A form can check spelling on your device. A read alone cannot show that data left.",
          )}
        </p>
      </div>
    );
  const matching = id === "early" || id === "match";
  const stopped = matching && (mode === "Strict" || choice === "cancel");
  const pending = matching && mode === "Warn" && !choice;
  function describe() {
    if (id === "unknown")
      return [
        "Unverified",
        "We could not check the contents. We do not know if the email was included.",
      ] as const;
    if (id === "submit")
      return [
        "Submit came first",
        "The form used the email after Submit. The early request rule does not apply.",
      ] as const;
    if (id === "visit")
      return [
        "No match found",
        "This request counts a visit. A tracker name alone does not mean it got the email.",
      ] as const;
    if (pending)
      return [
        "Allow this practice request?",
        "The email matches before submit. Choose what happens next.",
      ] as const;
    if (stopped)
      return [
        "The page reports a stop",
        "Only this attempt was cancelled in the example. The site could try again.",
      ] as const;
    return [
      choice === "allow"
        ? "You allowed this attempt"
        : "The site tried to send the email",
      "The request matched the email before submit. We cannot tell if it arrived.",
    ] as const;
  }
  const [title, note] = describe();
  return (
    <>
      <Route from={shop} to={target} stopped={stopped} />
      <TrackerLabel origin={target} />
      <div className="play-note">
        <strong>{t(title)}</strong>
        <p>{t(note)}</p>
        {pending && (
          <div className="play-actions">
            <button
              onClick={() => {
                setChoice("cancel");
              }}
            >
              {t("Cancel")}
            </button>
            <button
              className="primary"
              onClick={() => {
                setChoice("allow");
              }}
            >
              {t("Allow once")}
            </button>
          </div>
        )}
      </div>
    </>
  );
}

export function Playground({ close }: { close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [stage, setStage] = useState<"empty" | "filled" | "run">("empty");
  const [scenario, setScenario] = useState<Scenario>(scenarios[0]);
  const [mode, setMode] = useState<Mode>("Monitor");
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => {
      dialog?.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="demo playground"
      aria-labelledby="play-title"
      onCancel={close}
    >
      <div className="walk-top">
        <span className="eyebrow">{t("Practice only")}</span>
        <button onClick={close}>{t("Close")}</button>
      </div>
      <div>
        <h2 id="play-title">{t("Testing playground")}</h2>
        <p>
          {t("This example sends nothing and adds nothing to your history.")}
        </p>
      </div>
      <label className="play-select">
        {t("Choose an example")}
        <select
          value={scenario.id}
          onChange={(e) => {
            const next = scenarios.find((item) => item.id === e.target.value);
            if (next) {
              setScenario(next);
              setStage("empty");
            }
          }}
        >
          {scenarios.map((item) => (
            <option key={item.id} value={item.id}>
              {t(item.label)}
            </option>
          ))}
        </select>
      </label>
      <fieldset>
        <legend>{t("Compare modes")}</legend>
        <div className="view-switch">
          {modes.map((m) => (
            <button
              key={m}
              aria-pressed={mode === m}
              onClick={() => {
                setMode(m);
              }}
            >
              {t(m)}
            </button>
          ))}
        </div>
        <small>
          {t(
            "Warn and Strict only work on some early requests made with fetch.",
          )}
        </small>
      </fieldset>
      <div className="sample">
        <Icon name="mail" />
        {stage === "empty" ? t("Empty field") : "demo@example.invalid"}
      </div>
      <section aria-live="polite" className="play-result">
        {stage === "empty" ? (
          <p>{t("Start by adding a sample email to the form.")}</p>
        ) : stage === "filled" ? (
          <p>{t("The field changed. We have no sign of a request yet.")}</p>
        ) : (
          <Outcome key={mode} scenario={scenario} mode={mode} />
        )}
      </section>
      <button
        className="primary"
        onClick={() => {
          setStage(
            stage === "empty" ? "filled" : stage === "filled" ? "run" : "empty",
          );
        }}
      >
        {t(
          stage === "empty"
            ? "Add sample email"
            : stage === "run"
              ? "Try again"
              : scenario.id === "submit"
                ? "Simulate Submit"
                : scenario.id === "early"
                  ? "Simulate an early request"
                  : "Run example",
        )}
      </button>
    </dialog>
  );
}
