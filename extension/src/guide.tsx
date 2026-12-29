import { Playground } from "./playground";
import { Learning } from "./learning";
import { LanguagePicker } from "./language-picker";
import { language, t } from "./i18n";
import { useEffect, useState } from "react";
import { Icon } from "./activity";
import { useOption } from "./preferences";

const steps = [
  [
    "Try it offline first",
    "Try a sample email without granting site access. The playground uses simulated requests. Keep personal data out of tests.",
  ],
  [
    "Start on a website",
    "On a regular website, open the shield and choose Activate on this tab before typing. Always-on site access is optional.",
  ],
  [
    "Check the destination",
    "Check for Monitoring Active and review request coverage. Open the dashboard to inspect attempts. A field read alone cannot prove delivery.",
  ],
] as const;

function Walkthrough({
  finish,
  practice,
}: {
  finish: () => void;
  practice: () => void;
}) {
  const [step, setStep] = useState(0);
  const [title, body] = steps[step] ?? steps[0];
  return (
    <section className="walk" aria-label={t("Getting started")}>
      <div className="walk-top">
        <span className="eyebrow">
          {t("Quick start ·")} {step + 1} {t("of 3")}
        </span>
        <button onClick={finish}>{t("Skip guide")}</button>
      </div>
      <div aria-live="polite">
        <h2>{t(title)}</h2>
        <p>{t(body)}</p>
        <a
          className="inline-block mt-2 underline font-semibold"
          style={{ color: "var(--accent)" }}
          href={"setup/index.html#" + language()}
          target="_blank"
          rel="noopener noreferrer"
        >
          {t("Setup in pictures")}
        </a>{" · "}
        <a className="underline" href="https://github.com/KaranOdedra01/Pre-Submit-Sniffer/blob/main/docs/privacy-policy.md"
          target="_blank" rel="noopener noreferrer">
          {t("Privacy policy")}
        </a>
      </div>
      <div className="walk-bottom">
        <span className="dots" aria-hidden="true">
          {steps.map(([t], i) => (
            <i key={t} className={step === i ? "current" : ""} />
          ))}
        </span>
        {step === 0 && (
          <button aria-haspopup="dialog" onClick={practice}>
            {t("Try a sample")}
          </button>
        )}
        {step > 0 && (
          <button
            onClick={() => {
              setStep(step - 1);
            }}
          >
            {t("Back")}
          </button>
        )}
        <button
          className="primary"
          onClick={() => {
            if (step === steps.length - 1) finish();
            else setStep(step + 1);
          }}
        >
          {step === steps.length - 1 ? t("Finish guide") : t("Next")}
          <Icon name="arrow" size={16} />
        </button>
      </div>
    </section>
  );
}

export function DisplayTools({ popup = false }: { popup?: boolean }) {
  const dark = useOption("dark");
  const large = useOption("large");
  const guided = useOption("guided");
  const [learning, setLearning] = useState(false);
  const [demo, setDemo] = useState(false);
  useEffect(() => {
    document.documentElement.classList.toggle("night", dark.enabled);
    document.documentElement.classList.toggle("large", large.enabled);
  }, [dark.enabled, large.enabled]);
  const show = guided.ready && !guided.enabled;
  return (
    <>
      <div className="display-tools">
        <LanguagePicker />
        <button
          aria-label={t("Dark mode")}
          title={t("Dark mode")}
          aria-pressed={dark.enabled}
          onClick={() => {
            dark.save(!dark.enabled);
          }}
        >
          <Icon name={dark.enabled ? "sun" : "moon"} size={17} />
          {!popup && t("Dark mode")}
        </button>
        <button
          aria-label={t("Larger text")}
          title={t("Larger text")}
          aria-pressed={large.enabled}
          onClick={() => {
            large.save(!large.enabled);
          }}
        >
          Aa
        </button>
        <button
          aria-expanded={show}
          onClick={() => {
            guided.save(show);
          }}
        >
          {t("Guide")}
        </button>
        <button
          aria-haspopup="dialog"
          onClick={() => {
            setLearning(true);
          }}
        >
          <Icon name="shield" size={16} />
          {t("Learn")}
        </button>
        <button
          aria-haspopup="dialog"
          className="try"
          onClick={() => {
            setDemo(true);
          }}
        >
          <Icon name="play" size={15} />
          {t("Playground")}
        </button>
      </div>
      {show && (
        <Walkthrough
          practice={() => {
            setDemo(true);
          }}
          finish={() => {
            guided.save(true);
          }}
        />
      )}
      {learning && (
        <Learning
          close={() => {
            setLearning(false);
          }}
        />
      )}
      {demo && (
        <Playground
          close={() => {
            setDemo(false);
          }}
        />
      )}
      {(dark.failed || large.failed || guided.failed) && (
        <p role="alert">{t("Could not save display settings.")}</p>
      )}
    </>
  );
}
