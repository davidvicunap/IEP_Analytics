import { describe, expect, it } from "vitest";
import { cleanProps, DESK_TASKS, funnel, isEventName, type EventRow } from "./funnel";

const now = new Date("2026-11-21T12:00:00Z");
const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString();

describe("what is recorded", () => {
  it("only known event names and small, non-identifying properties", () => {
    expect(isEventName("visit")).toBe(true);
    for (const n of ["company_switched", "line_charted", "line_compared", "chart_saved", "figure_opened", "figure_in_filing", "filing_read", "filing_found", "filing_searched"]) expect(isEventName(n), n).toBe(true);
    expect(isEventName("bought_ORCL")).toBe(false);
    expect(cleanProps({ by: "keys", symbol: "ORCL" })).toEqual({ by: "keys" });
    expect(cleanProps({ channel: "telegram", n: 3, ok: true, symbol: "ORCL", note: "free text here", "bad key": 1 })).toEqual({ channel: "telegram", n: 3, ok: true });
    expect(cleanProps([1, 2])).toEqual({});
  });
});

describe("the funnel", () => {
  it("counts people per step, the active ones and who came back in their second week", () => {
    const rows: EventRow[] = [
      // ana: did everything, came back on day 9
      { owner: "ana", name: "visit", at: daysAgo(20) },
      { owner: "ana", name: "position_added", at: daysAgo(20) },
      { owner: "ana", name: "plan_saved", at: daysAgo(20) },
      { owner: "ana", name: "alerts_telegram_on", at: daysAgo(20) },
      { owner: "ana", name: "alert_sent", at: daysAgo(12) },
      { owner: "ana", name: "visit", at: daysAgo(11) },
      { owner: "ana", name: "alert_opened", at: daysAgo(2) },
      // luis: imported, never came back
      { owner: "luis", name: "visit", at: daysAgo(40) },
      { owner: "luis", name: "import_done", at: daysAgo(40) },
      // eva: new this week
      { owner: "eva", name: "visit", at: daysAgo(1) },
    ];
    expect(funnel(rows, now)).toEqual({
      people: 3,
      active7: 2,
      active30: 2,
      steps: { visit: 3, position: 2, exit: 1, alertsOn: 1, alertSent: 1, alertOpened: 1 },
      path: { followed: 0, fairValue: 0, plan: 0 },
      desk: Object.fromEntries(DESK_TASKS.map((k) => [k, { people: 0, times: 0 }])),
      week2: { eligible: 2, returned: 1 },
    });
  });

  it("follows people from following a stock to their own fair value and plan, each step among those who did the one before", () => {
    const rows: EventRow[] = [
      { owner: "ana", name: "company_followed", at: daysAgo(5) },
      { owner: "ana", name: "fair_value_set", at: daysAgo(4) },
      { owner: "ana", name: "plan_saved", at: daysAgo(2) },
      { owner: "luis", name: "company_followed", at: daysAgo(5) },
      { owner: "luis", name: "fair_value_set", at: daysAgo(5) },
      { owner: "eva", name: "company_followed", at: daysAgo(1) },
      { owner: "noa", name: "fair_value_set", at: daysAgo(1) }, // on a stock she holds, never followed one: not on this path
      { owner: "noa", name: "plan_saved", at: daysAgo(1) },
    ];
    expect(funnel(rows, now).path).toEqual({ followed: 3, fairValue: 2, plan: 1 });
  });

  it("counts the desk's tasks: how many people, how many times", () => {
    const rows: EventRow[] = [
      { owner: "ana", name: "company_switched", at: daysAgo(3) },
      { owner: "ana", name: "company_switched", at: daysAgo(3) },
      { owner: "ana", name: "figure_opened", at: daysAgo(3) },
      { owner: "luis", name: "company_switched", at: daysAgo(1) },
    ];
    expect(funnel(rows, now).desk).toMatchObject({ company_switched: { people: 2, times: 3 }, figure_opened: { people: 1, times: 1 }, filing_read: { people: 0, times: 0 } });
  });
});
