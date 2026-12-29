import { ComparisonPanel } from "../extension/src/comparison-panel";
import { compareRequests } from "../extension/src/request-comparison";
import { privacyRisk } from "../extension/src/security/risk-engine";
import { FlowMap } from "../extension/src/flow-map";
import { SiteReport } from "../extension/src/site-report";
import { badgeText } from "../extension/src/background/badge";
import { createDefaultMonitoringState } from "../extension/src/storage/monitoring-store";
import { render, cleanup, screen, fireEvent } from "@testing-library/react";
import { activityScope, activityTimeline } from "../extension/src/activity-filter";
import { PageWindow } from "../extension/src/activity-list";
import { ExportReport } from "../extension/src/export-report";
import { SiteRulesTools } from "../extension/src/reports";
import { afterEach, it, expect, vi } from "vitest";
import type { FieldEvent, NetworkEvent } from "../extension/src/shared/types";
import { resolveEdits } from "../extension/src/edit-links";
import { ActivityRow, Highlight } from "../extension/src/activity";
afterEach(cleanup);
const e: NetworkEvent = {
  eventId: "attempt_1",
  schemaVersion: 1,
  requestApi: "fetch",
  method: "POST",
  destinationOrigin: "http://127.0.0.1:3001",
  pageOrigin: "http://127.0.0.1:3000",
  isThirdParty: "unknown",
  payloadType: "text",
  bodyByteLength: null,
  inspectionStatus: "inspected_metadata",
  trustProvenance: "main_world_untrusted_page_telemetry",
  timestamp: 1,
  sequence: 1,
  tabId: 1,
  frameId: 0,
  evidence: { category: "email", action: "observed", timing: "before" },
};
const edit: FieldEvent = {
  eventId: "edit_email", fieldId: "f_31", eventType: "input", controlKind: "input",
  schemaVersion: 1, fieldType: "email", sensitivityHint: "email", inShadowDom: false,
  timestamp: 200, sequence: 2, tabId: 1, frameId: 0, pageOrigin: e.pageOrigin,
};
const linked: NetworkEvent = { ...e, timestamp: 15200, browserObservation: "onBeforeRequest",
  evidence: { category: "email", categories: ["email"], editIds: [edit.eventId],
    action: "observed", timing: "before" } };

it("shows the reported location per category without attributing a source to legacy events", () => {
  const event: NetworkEvent = { ...e, payloadType: "json_like", evidence: {
    category: "email", timing: "before", action: "observed", categories: ["email", "phone"],
    sources: [["body", "query_base64"], ["query"]],
  }};
  const { container, rerender } = render(<ActivityRow event={event} />);
  expect(container).toHaveTextContent("Email · JSON body, URL query (Base64)");
  expect(container).toHaveTextContent("Phone number · URL query");
  rerender(<ActivityRow event={e} />);
  expect(container).toHaveTextContent("This report did not record match locations.");
});

it("splits retained attempts at the midpoint and separates inspection from corroboration", () => {
  const calls: NetworkEvent[] = [
    { ...e, timestamp: 99 }, { ...e, timestamp: 100 },
    { ...e, timestamp: 149, evidence: { category: "email", timing: "before", action: "cancelled" } },
    { ...linked, timestamp: 150 },
    { ...e, timestamp: 200, destinationOrigin: null, inspectionStatus: "uninspected_stream",
      evidence: { category: "none", action: "unverified", timing: "unknown" } },
    { ...e, timestamp: 201 },
  ];
  const data = compareRequests(calls, 100, 200);
  expect(data?.earlier).toEqual({ attempts: 2, beforeSubmitMatches: 2, browserMetadata: 0, uninspected: 0 });
  expect(data?.later).toEqual({ attempts: 2, beforeSubmitMatches: 1, browserMetadata: 1, uninspected: 1 });
  expect(data?.destinations.map(row => [row.origin, row.earlier.attempts, row.later.attempts]))
    .toEqual([[e.destinationOrigin, 2, 1], [null, 0, 1]]);
  expect(JSON.stringify(data)).not.toMatch(/eventId|tabId|frameId|editIds|f_31|edit_email|pageOrigin/);
});

it("shows five busiest destinations with deterministic ties while preserving the full comparison", () => {
  const calls = [6, 5, 4, 3, 2, 1, 6].map(n => ({
    ...e, destinationOrigin: "https://d" + String(n) + ".invalid",
  }));
  const data = compareRequests(calls, 0, 100);
  expect(data?.destinations).toHaveLength(6);
  expect(data?.destinations[0]?.origin).toBe("https://d6.invalid");
  const { container } = render(<ComparisonPanel data={data} />);
  expect(container).toHaveTextContent("d6.invalid");
  expect(container).not.toHaveTextContent("d5.invalid");
  expect(container).toHaveTextContent("missing history");
});

it("keeps after-submit origins and unrelated attempts out of the website destination ranking", () => {
  const after: NetworkEvent = { ...e, evidence: { category: "none", timing: "submit_seen", action: "observed" } };
  const data = compareRequests([e, after, { ...after, destinationOrigin: "https://payment.invalid" }], 0, 10);
  const { container } = render(<ComparisonPanel data={data} matchedRoutesOnly />);
  expect(container).not.toHaveTextContent("payment.invalid");
  expect(container.querySelector("tbody:last-child td")).toHaveTextContent(/^1$/);
  expect(container.querySelector("tbody:first-of-type td")).toHaveTextContent(/^3$/);
});

it("omits comparisons without saved attempts or a usable time range", () => {
  expect(compareRequests([e], 2, 10)).toBeUndefined();
  expect(compareRequests([e], 1, 1)).toBeUndefined();
  expect(compareRequests([e], 10, 1)).toBeUndefined();
  expect(compareRequests([e], NaN, 1)).toBeUndefined();
});

it("rejects stale, future, unrelated and incompatible references without borrowing a nearby edit", () => {
  const fresh = { ...edit, timestamp: 201 };
  const lookup = (candidate: FieldEvent) => resolveEdits(linked,
    new Map([[edit.eventId, candidate], ["other", { ...fresh, eventId: "other" }]]))[0]?.edit;
  expect(lookup(fresh)).toBe(fresh);
  for (const change of [
    { timestamp: 200 }, { timestamp: 15201 }, { tabId: 2 }, { frameId: 1 },
    { eventId: "other" }, { pageOrigin: "https://other.invalid" }, { sensitivityHint: "tel" },
    { fieldType: "password" }, { eventType: "script_read" },
  ] as const) expect(lookup({ ...fresh, ...change })).toBeUndefined();
  expect(resolveEdits(e, new Map([[edit.eventId, fresh]]))[0]?.edit).toBeUndefined();
});

it("orders edits independently of category order and keeps untimed Chrome metadata off the timeline", () => {
  const phone: FieldEvent = { ...edit, fieldId: "f_32", fieldType: "tel",
    eventId: "edit_phone", sensitivityHint: "tel", timestamp: 300 };
  const event: NetworkEvent = { ...linked, timestamp: 500, evidence: {
    category: "phone", categories: ["phone", "email"], editIds: [phone.eventId, edit.eventId],
    action: "observed", timing: "submit_seen" } };
  const { container } = render(<ActivityRow event={event} edits={new Map([
    [edit.eventId, edit], [phone.eventId, phone]])} />);
  expect(Array.from(container.querySelectorAll(".evidence-steps time"),
    time => Date.parse(time.getAttribute("datetime") ?? ""))).toEqual([200, 300, 500]);
  expect(container).toHaveTextContent("Recent edits support each reported category");
  expect(container).toHaveTextContent("It may belong to another form");
  expect(container).toHaveTextContent("Delivery is unknown");
  expect(container).not.toHaveTextContent("f_31");
});

it("explains gaps, uncertain attribution and page-only stops independently of browser evidence", () => {
  const { container, rerender } = render(<ActivityRow event={linked} />);
  expect(container).toHaveTextContent("Field attribution is uncertain");
  expect(container).not.toHaveTextContent("within 750 ms");
  rerender(<ActivityRow event={linked} advanced />);
  expect(container).toHaveTextContent("within 750 ms");
  expect(container).toHaveTextContent("did not inspect the body");
  rerender(<ActivityRow event={{ ...linked, coverageFlags: ["wrapper_tampered"] }} />);
  expect(container).toHaveTextContent("Limited evidence");
  rerender(<ActivityRow event={{ ...e, evidence: { category: "email", action: "cancelled", timing: "before" } }} />);
  expect(container).toHaveTextContent("no independent browser confirmation");
  rerender(<ActivityRow event={{ ...e, evidence: { category: "none", action: "observed", timing: "unknown" } }} />);
  expect(container).toHaveTextContent("No field match was reported");
  expect(container).toHaveTextContent("may still have proceeded");
});

it("scopes decision history to reported allows and stops without assigning a cause", () => {
  const allowed = { ...e, evidence: { category: "email", timing: "before", action: "allowed" } } as const;
  const stop = { ...e, timestamp: 3, evidence: { ...allowed.evidence, action: "cancelled" } } as const;
  const calls = [e, allowed, stop, { ...e, evidence: { ...allowed.evidence, action: "unverified" as const } }];
  expect(activityScope([edit], calls, "", "", "")["Protection decisions"]).toEqual([allowed, stop]);
  expect(activityScope([], calls, "fetch", "allowed", "")["Protection decisions"]).toEqual([allowed]);
  expect(activityScope([], calls, "", "", "https://other.invalid")["Protection decisions"]).toEqual([]);
});

it("limits browser metadata to independently marked requests inside the current scope", () => {
  const groups = activityScope([edit], [linked, e, { ...linked, requestApi: "xhr" }], "fetch", "observed", "");
  expect(activityTimeline(groups, "Browser metadata")).toEqual([linked]);
});

it("combines request filters without widening a missing destination or sorting saved history in place", () => {
  const stopped = { ...e, eventId: "stopped_1", timestamp: 4,
    evidence: { category: "email", timing: "before", action: "cancelled" } } as const;
  const calls = [e, stopped, { ...stopped, destinationOrigin: "https://other.invalid" },
    { ...e, requestApi: "xhr" as const }];
  const scoped = activityScope([], calls, "fetch", "cancelled", stopped.destinationOrigin ?? "");
  expect(activityTimeline(scoped, "Matches")).toEqual([stopped]);
  expect(activityTimeline(scoped, "Reported stops")).toEqual([stopped]);
  expect(activityTimeline(scoped, "Known trackers")).toEqual([]);
  expect(activityTimeline(activityScope([], calls, "", "", "https://gone.invalid"), "Requests")).toEqual([]);
  expect(activityTimeline(activityScope([], calls, "", "", ""), "Requests")[0]).toBe(stopped);
  expect(calls[0]).toBe(e);
});

it("keeps older reports without a decision in the unverified outcome filter", () => {
  const legacy: NetworkEvent = { ...e };
  Reflect.deleteProperty(legacy, "evidence");
  const scoped = activityScope([], [e, legacy], "", "unverified", "");
  expect(scoped.Requests).toEqual([legacy]);
  expect(scoped.Matches).toEqual([]);
});

it("bounds rendered items, clamps shrinking history and resets paging on filter changes", () => {
  const list = (length: number, key: string) =>
    <PageWindow items={Array.from({ length }, (_, i) => i)} label="Activity page" resetKey={key} counts>
      {items => <ul>{items.map(item => <li key={item}>{item}</li>)}</ul>}
    </PageWindow>;
  const { rerender } = render(list(1000, "all"));
  const status = screen.getByRole("status");
  expect(screen.getAllByRole("listitem")).toHaveLength(25);
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "39" } });
  expect(status).toHaveTextContent("976–1000 / 1000");
  rerender(list(31, "all"));
  expect(screen.getAllByRole("listitem")).toHaveLength(6);
  expect(status).toHaveTextContent("26–31 / 31");
  fireEvent.click(screen.getByRole("button", {name:"Next page"}));
  expect(status).toHaveTextContent("26–31 / 31");
  rerender(list(31, "requests"));
  expect(status).toHaveTextContent("1–25 / 31");
  rerender(list(0, "requests"));
  expect(status).toHaveTextContent("0–0 / 0");
  expect(screen.queryByRole("combobox")).toBeNull();
});

it("shows every category and avoids linking a different frame or an ambiguous edit", () => {
  const event: NetworkEvent = {
    ...e, destinationOrigin: e.pageOrigin,
    evidence: { category: "card", categories: ["card", "email", "phone"],
      editIds: ["edit_card", null, "edit_phone"], action: "observed", timing: "before" },
  };
  const edit = {
    eventId: "edit_card", fieldId: "f_14", eventType: "input", controlKind: "input",
    schemaVersion: 1, fieldType: "text", sensitivityHint: "card_like", inShadowDom: false,
    timestamp: 1, sequence: 1, tabId: 1, frameId: 0, pageOrigin: e.pageOrigin,
  } as const;
  const phone = { ...edit, eventId: "edit_phone", fieldId: "f_15", frameId: 2, sensitivityHint: "tel" } as const;
  const { container } = render(<ActivityRow event={event} advanced edits={new Map<string,
    import("../extension/src/shared/types").FieldEvent>([[edit.eventId, edit], [phone.eventId, phone]])} />);
  expect(container).toHaveTextContent("Possible card number, Email, Phone number");
  expect(container).toHaveTextContent("One recent edit fits this page report.");
  expect(container).toHaveTextContent("Several recent fields fit this category.");
  expect(container).toHaveTextContent("The related edit is unavailable.");
  expect(container).toHaveTextContent("f_14");
  expect(container).not.toHaveTextContent("f_15");
  expect(privacyRisk(event).level).toBe("first");
});
it("explains a field-only visit without claiming safety", () => {
  render(<Highlight fields={4} calls={[]} />);
  expect(screen.getByText(/We did not see a request/)).toBeInTheDocument();
  expect(screen.queryByText(/safe|blocked/i)).toBeNull();
});
it("shows the last matching route even when a later request has no match", () => {
  render(
    <Highlight
      fields={4}
      calls={[
        e,
        {
          ...e,
          timestamp: 3,
          destinationOrigin: "https://other.invalid",
          evidence: {
            category: "none",
            timing: "unknown",
            action: "unverified",
          },
        },
      ]}
    />,
  );
  expect(screen.getByText("127.0.0.1:3000")).toBeInTheDocument();
  expect(screen.getByText("127.0.0.1:3001")).toBeInTheDocument();
  expect(screen.queryByText(/other.invalid/)).toBeNull();
  expect(screen.getByText(/cannot tell if it arrived/)).toBeInTheDocument();
});
it("keeps unreadable calls distinct from successful delivery", () => {
  render(
    <ActivityRow
      event={{
        ...e,
        destinationOrigin: null,
        evidence: { category: "none", timing: "unknown", action: "unverified" },
      }}
    />,
  );
  expect(screen.getByText("Not verified")).toBeInTheDocument();
  expect(screen.queryByText(/email matched/i)).toBeNull();
});

it.each([
  ["uninspected_locked", /locked or already used/],
  ["uninspected_stream", /left the stream unread/],
  ["uninspected_binary", /Binary contents/],
  ["uninspected_error", /could not safely inspect/],
  ["uninspected_opaque", /Inspection was incomplete/],
] as const)("explains %s without claiming a negative result", (inspectionStatus, reason) => {
  render(<ActivityRow event={{ ...e, inspectionStatus,
    evidence: { category: "none", timing: "unknown", action: "unverified" } }} />);
  expect(screen.getByText(reason)).toBeInTheDocument();
  expect(screen.queryByText(/No whole value matched/)).toBeNull();
});

it("separates browser metadata from the page's match explanation", () => {
  render(<ActivityRow advanced event={{ ...e, browserObservation: "onBeforeRequest" }} />);
  expect(screen.getByText("Page report with matching Chrome metadata")).toBeInTheDocument();
  expect(screen.getByText(/page reported a whole value match/)).toBeInTheDocument();
  expect(screen.getByText(/Delivery is unknown/)).toBeInTheDocument();
});

it("counts only retained matches and clears an invalid or empty badge", () => {
  const state = createDefaultMonitoringState();
  expect(badgeText(null)).toBe("");
  expect(badgeText(state)).toBe("");
  const saved = {
    ...state,
    networkEvents: [
      e,
      {
        ...e,
        eventId: "attempt_2",
        evidence: { category: "none", action: "observed", timing: "unknown" },
      },
    ],
  };
  expect(badgeText(saved, 10)).toBe("1");
  expect(badgeText(saved, 10 + state.retentionMs)).toBe("");
});

function showReport(networkEvents: NetworkEvent[], form = false) {
  const history = {
    ...createDefaultMonitoringState(),
    networkEvents,
    events: form
      ? [
          {
            eventId: "evt_000001",
            schemaVersion: 1,
            fieldId: "f_1",
            controlKind: "input",
            fieldType: "email",
            sensitivityHint: "email",
            eventType: "input",
            inShadowDom: false,
            timestamp: 1,
            sequence: 1,
            tabId: 1,
            frameId: 0,
            pageOrigin: e.pageOrigin,
          } as const,
        ]
      : [],
  };
  return render(
    <SiteReport
      history={history}
      site={e.pageOrigin}
      sites={[e.pageOrigin]}
      choose={() => undefined}
      activity={() => undefined}
    />,
  );
}
it("keeps reports separate by page address including port, across tabs", () => {
  const { container } = showReport([
    e,
    {
      ...e,
      tabId: 2,
      evidence: { category: "phone", timing: "before", action: "allowed" },
    },
    {
      ...e,
      pageOrigin: "http://127.0.0.1:3002",
      destinationOrigin: "https://elsewhere.invalid",
      evidence: { category: "card", timing: "before", action: "cancelled" },
    },
  ]);
  expect(screen.getByText(/2 requests matched/)).toBeInTheDocument();
  expect(screen.getByText(/Phone number .*1/)).toBeInTheDocument();
  expect(container).not.toHaveTextContent(/elsewhere|stopped/i);
  expect(container.querySelector(".report-columns")).not.toHaveTextContent(
    /card/i,
  );
  expect(container.querySelector(".risk-grid strong")).toHaveTextContent(/^2$/);
  expect(
    container.querySelectorAll(
      ".report-columns section:first-child > .report-row strong",
    )[0],
  ).toHaveTextContent("127.0.0.1:3001");
});
it("keeps unknown destinations and uncertain matches visible", () => {
  showReport([
    {
      ...e,
      destinationOrigin: null,
      evidence: { category: "card", timing: "before", action: "unverified" },
    },
  ]);
  expect(screen.getByText("Address unknown")).toBeInTheDocument();
  expect(screen.getByText(/could not fully check/)).toBeInTheDocument();
  expect(screen.getByText(/Possible card number .*1/)).toBeInTheDocument();
});
it("excludes submitted and unreadable requests from matching routes", () => {
  const { container } = showReport([
    {
      ...e,
      evidence: { category: "none", timing: "submit_seen", action: "observed" },
    },
    {
      ...e,
      inspectionStatus: "uninspected_binary",
      evidence: { category: "none", timing: "unknown", action: "unverified" },
    },
  ]);
  expect(container).toHaveTextContent(/no matching requests/i);
  expect(container).toHaveTextContent(/1 of 2/);
  expect(container).not.toHaveTextContent(/3001/i);
  expect(container.querySelector(".report-columns")).not.toHaveTextContent(
    /safe/i,
  );
  expect(
    [...container.querySelectorAll(".risk-grid strong")].map(
      (n) => n.textContent,
    ),
  ).toEqual(["0", "0", "1", "1"]);
  expect(screen.queryByText(/^safe$/i)).toBeNull();
});
it("distinguishes empty history from field actions alone", () => {
  const view = showReport([]);
  expect(screen.getByText(/No activity saved/)).toBeInTheDocument();
  view.unmount();
  showReport([], true);
  expect(
    screen.getByText("Form activity was recorded. No requests were saved."),
  ).toBeInTheDocument();
});

it("maps shared destinations separately by source and combines repeated attempts", () => {
  const { container } = render(
    <FlowMap
      calls={[
        e,
        { ...e, tabId: 2 },
        {
          ...e,
          pageOrigin: "https://second.invalid",
          evidence: { category: "phone", action: "allowed", timing: "before" },
        },
      ]}
    />,
  );
  const trees = container.querySelectorAll(".flow-tree");
  expect(trees).toHaveLength(2);
  expect(trees[0]).toHaveTextContent("2 attempts");
  expect(trees[0]).not.toHaveTextContent("Phone");
  expect(trees[1]).toHaveTextContent("Phone number");
  expect(container.querySelectorAll("summary")).toHaveLength(2);
});
it("keeps unknown routes distinct and labels uncertain matches", () => {
  render(
    <FlowMap
      calls={[
        {
          ...e,
          destinationOrigin: null,
          evidence: {
            category: "email",
            timing: "before",
            action: "unverified",
          },
        },
      ]}
    />,
  );
  expect(screen.getByText("Unknown destination")).toBeInTheDocument();
  expect(screen.getByText("Not verified (1)")).toBeInTheDocument();
});
it("draws no route without a saved before-submit match by default", () => {
  const { container, rerender } = render(<FlowMap calls={[]} />);
  expect(container).toHaveTextContent("No saved request attempts");
  rerender(
    <FlowMap
      calls={[
        {
          ...e,
          evidence: {
            category: "none",
            timing: "submit_seen",
            action: "observed",
          },
        },
      ]}
    />,
  );
  expect(container).toHaveTextContent("No saved matches");
  expect(container.querySelector("summary")).toBeNull();
});

it("explains a different address without inferring ownership", () => {
  expect(privacyRisk(e)).toEqual({
    level: "first",
    reason: expect.stringContaining("same company"),
  });
});
it("prioritizes a possible card match at the same address", () => {
  const result = privacyRisk({
    ...e,
    destinationOrigin: e.pageOrigin,
    evidence: { category: "card", timing: "before", action: "observed" },
  });
  expect(result.level).toBe("first");
  expect(result.reason).toContain("possible card");
});
it("keeps the priority independent of allowance or a reported stop", () => {
  for (const action of ["observed", "allowed", "cancelled"] as const) {
    const risk = privacyRisk({
      ...e,
      destinationOrigin: e.pageOrigin,
      evidence: { action, category: "phone", timing: "before" },
    });
    expect(risk.level).toBe("review");
    expect(risk.reason).toContain("phone");
  }
});
it("gives uncertainty precedence even with a reported match", () => {
  for (const extra of [
    { coverageFlags: ["wrapper_tampered"] },
    { coverageFlags: ["destination_unverified"] },
    { destinationOrigin: null },
    { inspectionStatus: "uninspected_binary" },
    { evidence: { category: "email", action: "unverified", timing: "before" } },
  ] as const) {
    const risk = privacyRisk({ ...e, ...extra });
    expect(risk.level).toBe("limited");
    expect(risk.reason).toContain("match was reported");
  }
});
it("does not prioritize an unrelated destination after submit", () => {
  const result = privacyRisk({
    ...e,
    evidence: { category: "none", timing: "submit_seen", action: "observed" },
  });
  expect(result.level).toBe("none");
  expect(result.reason).not.toMatch(/safe|malicious/i);
});
it("treats missing evidence as limited coverage", () => {
  const { evidence, ...legacy } = e;
  expect(evidence).toBeDefined();
  expect(privacyRisk(legacy).level).toBe("limited");
});

it("keeps export date bounds valid if the view stays open across local midnight", () => {
  vi.useFakeTimers();
  try {
    const day1 = new Date(2026, 5, 10, 23, 55, 0).getTime();
    vi.setSystemTime(day1);
    const retentionMs = 24 * 3600000;
    const recentEvent = { ...e, timestamp: day1 - 60000 };
    const { rerender } = render(
      <ExportReport
        events={[recentEvent]}
        site={e.pageOrigin}
        filter="All"
        destination=""
        retentionMs={retentionMs}
        close={() => undefined}
      />,
    );
    expect(screen.getByRole("button", { name: "Download JSON" })).toBeEnabled();

    const day2 = new Date(2026, 5, 11, 0, 5, 0).getTime();
    vi.setSystemTime(day2);
    rerender(
      <ExportReport
        events={[{ ...e, timestamp: day2 - 60000 }]}
        site={e.pageOrigin}
        filter="All"
        destination=""
        retentionMs={retentionMs}
        close={() => undefined}
      />,
    );
    expect(screen.getByRole("button", { name: "Download JSON" })).toBeEnabled();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  } finally {
    vi.useRealTimers();
  }
});

it("adds normalized destination rules, rejects invalid addresses, and resets saved site rules", async () => {
  const setMock = vi.fn(() => Promise.resolve());
  const removeMock = vi.fn(() => Promise.resolve());
  (globalThis as { chrome?: unknown }).chrome = {
    storage: { session: { get: () => Promise.resolve({ "fetch-rule:https://shop.example/https://api.example": "cancel" }),
      set: setMock, remove: removeMock } },
  };
  try {
    render(
      <SiteRulesTools
        origin="https://shop.example"
        savedRuleKeys={["fetch-rule:https://shop.example/https://api.example"]}
      />,
    );

    const input = screen.getByLabelText("Destination address");
    fireEvent.change(input, { target: { value: "not a valid url" } });
    fireEvent.click(screen.getByRole("button", { name: "Add rule" }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Enter a valid HTTP or HTTPS address.",
    );
    expect(setMock).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: "wss://api.example/chat" } });
    fireEvent.click(screen.getByRole("button", { name: "Add rule" }));
    expect(screen.getByRole("alert")).toHaveTextContent("WebSocket rules cannot stop messages");
    fireEvent.change(input, { target: { value: "https://api.example:443/path" } });
    fireEvent.click(screen.getByRole("button", { name: "Add rule" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("already saved");
    fireEvent.change(screen.getByLabelText("New rule action"), { target: { value: "allow" } });
    fireEvent.click(screen.getByRole("button", { name: "Add rule" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("A different rule exists");
    expect(setMock).not.toHaveBeenCalled();
    fireEvent.change(input, {
      target: { value: "https://collector.example/track?id=1" },
    });
    fireEvent.change(screen.getByLabelText("New rule action"), {
      target: { value: "allow" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add rule" }));
    await screen.findByText("Rule saved.");
    expect(setMock).toHaveBeenCalledWith({
      "fetch-rule:https://shop.example/https://collector.example": "allow",
    });

    fireEvent.click(screen.getByRole("button", { name: "Reset site rules" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(removeMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Reset site rules" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm reset" }));
    await screen.findByText("Site rules reset. Site mode is unchanged.");
    expect(removeMock).toHaveBeenCalledWith([
      "fetch-rule:https://shop.example/https://api.example",
    ]);
  } finally {
    delete (globalThis as { chrome?: unknown }).chrome;
  }
});
