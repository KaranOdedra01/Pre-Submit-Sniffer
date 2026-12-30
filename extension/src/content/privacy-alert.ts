import { identifyTracker } from "../shared/trackers";
import common from "../shared/alert-messages.json";
import { languageOf, translate, type Language } from "../shared/language";
import { headline, explanation } from "../shared/match-copy";
import type { ContentNetworkAttempt } from "../shared/types";

const lifetime = 12000;
const styles = `
:host{all:initial!important;position:fixed!important;right:14px!important;bottom:14px!important;z-index:2147483647!important;display:block!important;width:min(354px,calc(100vw - 28px))!important;direction:ltr!important}
section{--paper:#fff;--line:#ddd9fa;--ink:#21223b;--accent:#5738bc;--tone:#f0edff;--muted:#545771;box-sizing:border-box;max-height:calc(100vh - 30px);overflow:auto;padding:17px 18px;background:var(--paper,#fff);border:1px solid var(--line,#ddd9fa);border-radius:18px;box-shadow:0 12px 46px #1d185d33,0 2px 8px #201f4014;font:14px/1.48 system-ui,sans-serif;color:var(--ink,#21223b);overflow-wrap:anywhere;text-align:left}
section.dark{--ink:#faf9ff;--paper:#141222;--line:#534576;--accent:#c5adff;--tone:#30264b;--muted:#ccc6de}
section.dark button:first-child{background:#6effd2;color:#09251f}
section.dark header span{background:#442c36;color:#ffb0b6}
section{border-top:3px solid var(--accent)}
section.large{font-size:17px}
header,footer{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
header{color:var(--accent,#5738bc);font-size:.88em;font-weight:700}
header span{border-radius:8px;background:var(--tone,#f0edff);padding:4px 8px}
h2{margin:12px 0 7px;font-size:1.22em;line-height:1.28;letter-spacing:-.02em}
p{margin:6px 0;color:var(--muted,#545771)}
strong{color:var(--ink,#21223b)}
aside{margin-top:10px;border-top:1px solid var(--line,#e3e3ef);padding-top:4px}
footer{margin-top:14px}
button{cursor:pointer;font:inherit;font-weight:600;padding:7px 11px;border-radius:9px;border:none;color:var(--accent,#5738bc);background:var(--tone,#f0edff)}
button:last-child{color:inherit;background:transparent;border:1px solid var(--line,#d9dbe6)}
button:focus-visible{outline:3px solid var(--accent,#5738bc);outline-offset:2px}
`;

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = "") {
  const el = document.createElement(tag);
  el.textContent = text;
  return el;
}

// The isolated script receives sanitized, page-reported evidence only.
// A closed shadow root keeps page styles out, but the page can remove or fake it.
function mount(dismiss: () => void, schedule: () => void) {
  let language: Language = "en";
  const t = (text: string) => translate(common, language, text);
  const host = element("div");
  const shadow = host.attachShadow({ mode: "closed" });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(styles);
  shadow.adoptedStyleSheets = [sheet];
  const panel = element("section");
  panel.lang = "en";
  panel.setAttribute("aria-label", "Pre-Submit Sniffer privacy alert");
  const live = element("div");
  live.setAttribute("role", "status");
  live.setAttribute("aria-atomic", "true");
  const header = element("header");
  const count = element("span");
  header.append("Pre-Submit Sniffer", count);
  const title = element("h2");
  const to = element("p");
  const status = element("p");
  live.append(header, title, to, status);
  const detail = element("aside");
  detail.hidden = true;
  const footer = element("footer");
  const more = element("button", "View details");
  const close = element("button", "Dismiss");
  more.type = close.type = "button";
  more.setAttribute("aria-expanded", "false");
  more.onclick = () => {
    detail.hidden = !detail.hidden;
    more.textContent = t(detail.hidden ? "View details" : "Hide details");
    more.setAttribute("aria-expanded", String(!detail.hidden));
    schedule();
  };
  close.onclick = dismiss;
  footer.append(more, close);
  panel.append(live, detail, footer);
  panel.onkeydown = (e) => {
    if (e.key === "Escape") dismiss();
  };
  panel.addEventListener("pointerleave", schedule);
  panel.addEventListener("focusout", schedule);
  shadow.append(panel);
  document.documentElement.append(host);
  return {
    host,
    panel,
    reading: () =>
      !!shadow.activeElement || panel.matches(":hover") || !detail.hidden,
    update(
      a: ContentNetworkAttempt,
      total: number,
      lang: Language,
      time: Date,
    ) {
      language = lang;
      panel.lang = lang;
      panel.setAttribute("aria-label", t("Pre-Submit Sniffer privacy alert"));
      more.textContent = t(detail.hidden ? "View details" : "Hide details");
      close.textContent = t("Dismiss");
      count.textContent =
        total === 1
          ? t("Before submit")
          : t("Latest of ") +
            String(total) +
            (language === "en" ? " matches" : "");
      title.textContent = t(headline(a));
      to.replaceChildren(
        t("Tried to send to "),
        element("strong", a.destinationOrigin ?? t("an unknown address")),
      );
      const service = identifyTracker(a.destinationOrigin);
      if (service)
        to.append(
          element(
            "span",
            " (" + service.name + " / " + t(service.category) + ")",
          ),
        );
      status.textContent = t(explanation(a));
      detail.replaceChildren(
        element("p", t("From ") + location.origin),
        element(
          "p",
          t("Seen at ") +
            time.toLocaleTimeString(lang === "en" ? undefined : lang),
        ),
        element("p", t("Request method: ") + a.requestApi + " " + a.method),
        element(
          "p",
          t(
            "The page reported a match with a field edited in the last 15 seconds, before we saw a form submission. Page reports can be wrong.",
          ),
        ),
      );
    },
  };
}

export function createPrivacyAlerts() {
  let current: ReturnType<typeof mount> | undefined;
  let timer: number | undefined;
  let total = 0;
  let lang: Language = "en";
  let latest: { attempt: ContentNetworkAttempt; time: Date } | undefined;
  let muted = false;
  let dark = true;
  let large = false;
  function clear() {
    window.clearTimeout(timer);
    current?.host.remove();
    current = undefined;
    latest = undefined;
    total = 0;
  }
  function schedule() {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      if (current?.host.isConnected && (current.reading() || document.hidden)) {
        schedule();
        return;
      }
      clear();
    }, lifetime);
  }
  function apply() {
    current?.panel.classList.toggle("dark", dark);
    current?.panel.classList.toggle("large", large);
  }
  return {
    clear,
    configure(key: string, value: unknown) {
      if (key === "ui-language") {
        lang = languageOf(value);
        if (latest) current?.update(latest.attempt, total, lang, latest.time);
      }
      if (key === "ui-muteAlerts") {
        muted = value === true;
        if (muted) clear();
      }
      if (key === "ui-dark") dark = (value ?? true) === true;
      if (key === "ui-large") large = value === true;
      apply();
    },
    show(a: ContentNetworkAttempt) {
      if (
        muted ||
        !a.evidence ||
        a.evidence.category === "none" ||
        a.evidence.timing !== "before"
      )
        return;
      if (!current?.host.isConnected) {
        clear();
        current = mount(clear, schedule);
      }
      apply();
      latest = { attempt: a, time: new Date() };
      current.update(a, ++total, lang, latest.time);
      schedule();
    },
  };
}
