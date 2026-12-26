import { useState, useRef, useEffect } from "react";
import { Icon } from "./activity";
import { t } from "./i18n";

const lessons = [
  {
    title: "Reading a field",
    scene: "You type an email. The form checks for a mistake.",
    clue: "A script read the email field. No request was seen.",
    choices: ["The email reached another site.", "The page read the field."],
    correct: 1,
    why: "A form can check spelling on your device. A read alone cannot show that data left.",
    address: "shop.example",
    icon: "edit",
  },
  {
    title: "Before you submit",
    scene: "You enter a phone number. You have not pressed Submit.",
    clue: "A request to stats.example matched the phone number.",
    choices: [
      "The site tried to send the number.",
      "The receiver saved the number.",
    ],
    correct: 0,
    why: "A match shows an attempt. We cannot see what the receiver got or saved.",
    address: "shop.example → stats.example",
    icon: "send",
  },
  {
    title: "A known tracker",
    scene: "A shop counts visits to its checkout page.",
    clue: "The address is on the tracker list. No field match was found.",
    choices: ["The address is known.", "The shop shared my email."],
    correct: 0,
    why: "The list identifies a service. Check the request details before deciding what it tried to send.",
    address: "www.google-analytics.com",
    icon: "search",
  },
  {
    title: "A reported stop",
    scene: "You try Strict mode on a form.",
    clue: "The page reports one matching request was cancelled.",
    choices: [
      "All ways of sending data are blocked.",
      "The report covers one attempt.",
    ],
    correct: 1,
    why: "The page can try again. Some ways of sending data are outside our view.",
    address: "shop.example → stats.example",
    icon: "stop",
  },
] as const;

export function Learning({ close }: { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [answer, setAnswer] = useState<number>();
  const [missed, setMissed] = useState<number[]>([]);
  const lesson = lessons[index];
  const right = lesson && answer === lesson.correct;
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => {
      node?.close();
    };
  }, []);
  useEffect(() => {
    heading.current?.focus();
  }, [index]);
  function move(next: number) {
    setRevealed(false);
    setAnswer(undefined);
    setIndex(next);
  }
  return (
    <dialog
      ref={dialog}
      onCancel={close}
      className="demo learning"
      aria-labelledby="lesson-title"
    >
      <div className="walk-top">
        <span className="eyebrow">
          {t("Privacy lessons")} · {Math.min(index + 1, lessons.length)} /{" "}
          {lessons.length}
        </span>
        <button onClick={close}>{t("Close")}</button>
      </div>
      <div className="lesson-progress" aria-hidden="true">
        {lessons.map((item, i) => (
          <i key={item.title} className={i <= index ? "filled" : ""} />
        ))}
      </div>
      <h2 id="lesson-title" tabIndex={-1} ref={heading}>
        {lesson ? t(lesson.title) : t("Lessons complete")}
      </h2>
      {lesson ? (
        <>
          <div className="mock">
            <strong>
              <Icon name={lesson.icon} />
              {lesson.address}
            </strong>
            <p>{t(lesson.scene)}</p>
            <div aria-live="polite">{revealed && <b>{t(lesson.clue)}</b>}</div>
          </div>
          {!revealed ? (
            <button
              className="primary"
              onClick={() => {
                setRevealed(true);
              }}
            >
              {t("Reveal the clue")}
              <Icon name="search" />
            </button>
          ) : (
            <>
              <fieldset>
                <legend>{t("What can you tell?")}</legend>
                {lesson.choices.map((choice, i) => (
                  <button
                    key={choice}
                    aria-pressed={answer === i}
                    disabled={right && i !== answer}
                    onClick={() => {
                      if (right) return;
                      setAnswer(i);
                      if (i !== lesson.correct && !missed.includes(index))
                        setMissed([...missed, index]);
                    }}
                  >
                    <span>{i === 0 ? "A" : "B"}</span>
                    {t(choice)}
                  </button>
                ))}
              </fieldset>
              <div role="status">
                {answer !== undefined && (
                  <p className="lesson-note">
                    <b>{right ? t("Correct") : t("Look again")}</b>{" "}
                    {t(lesson.why)}
                  </p>
                )}
              </div>
              {right && (
                <button
                  className="primary"
                  onClick={() => {
                    move(index + 1);
                  }}
                >
                  {index === lessons.length - 1 ? t("See results") : t("Next")}
                  <Icon name="arrow" />
                </button>
              )}
            </>
          )}
        </>
      ) : (
        <>
          <div className="mock">
            <strong>
              <Icon name="shield" />
              {t("Right on the first try")} · {lessons.length - missed.length} /{" "}
              {lessons.length}
            </strong>
            {missed.length > 0 && (
              <div>
                <b>{t("Review these lessons")}</b>
                {lessons.map(
                  (item, i) =>
                    missed.includes(i) && (
                      <p key={item.title}>{t(item.title)}</p>
                    ),
                )}
              </div>
            )}
          </div>
          <p>
            {t(
              "On a real site, check the field, destination and result in the dashboard.",
            )}
          </p>
          <button
            className="primary"
            onClick={() => {
              setMissed([]);
              move(0);
            }}
          >
            {t("Practice again")}
          </button>
        </>
      )}
      <small>
        {t("This example sends nothing and adds nothing to your history.")}
      </small>
    </dialog>
  );
}
