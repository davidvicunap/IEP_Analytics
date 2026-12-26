import { describe, expect, it } from "vitest";
import { eventOf, filingEvents, periodOf } from "./filingEvents";
import type { Filing } from "./filingsShared";

let n = 0;
const f = (form: string, filed: string, over: Partial<Filing> = {}): Filing => ({ accn: `${form}:${filed}:${n++}`, form, filed, reportDate: null, primaryDocument: "d.htm", description: "", items: [], inlineXbrl: false, ...over });
const shape = (list: Filing[]) => filingEvents([...list].sort((a, b) => (a.filed < b.filed ? 1 : -1))).map((e) => [e.kind, e.date, e.filings.map((x) => x.form)]);

describe("filings as events", () => {
  it("a quarter's results are the press release and the 10-Q, even weeks apart", () => {
    const list = [f("8-K", "2026-10-13", { items: ["2.02"] }), f("10-Q", "2026-11-03", { reportDate: "2026-09-30" }), f("8-K", "2026-07-14", { items: ["2.02"] }), f("10-Q", "2026-08-03", { reportDate: "2026-06-30" })];
    expect(shape(list)).toEqual([["results", "2026-10-13", ["8-K", "10-Q"]], ["results", "2026-07-14", ["8-K", "10-Q"]]]);
    const e = eventOf(list, list[1].accn)!;
    expect(periodOf(e)).toEqual({ end: "2026-09-30", annual: false });
  });

  it("a report nobody announced, and results still without a report, stand alone", () => {
    expect(shape([f("8-K", "2026-10-13", { items: ["2.02"] }), f("10-Q", "2026-05-01")])).toEqual([["results", "2026-10-13", ["8-K"]], ["results", "2026-05-01", ["10-Q"]]]);
    expect(periodOf(filingEvents([f("8-K", "2026-10-13", { items: ["2.02"] })])[0])).toBeNull();
  });

  it("an amendment sits with the report it corrects", () => {
    expect(shape([f("10-K", "2026-02-01", { reportDate: "2025-12-31" }), f("10-K/A", "2026-04-20", { reportDate: "2025-12-31" })])).toEqual([["results", "2026-02-01", ["10-K", "10-K/A"]]]);
  });

  it("the yearly meeting is the proxy, what followed it and the vote; the next proxy starts another", () => {
    expect(shape([f("DEFA14A", "2026-04-10"), f("DEF 14A", "2026-04-09"), f("8-K", "2026-06-01", { items: ["5.07"] }), f("DEFA14A", "2026-06-20")])).toEqual([["meeting", "2026-06-20", ["DEFA14A"]], ["meeting", "2026-04-09", ["DEF 14A", "DEFA14A", "8-K"]]]);
  });

  it("insider forms and note offerings fold into a line a month", () => {
    expect(shape([f("4", "2026-10-02"), f("4", "2026-10-20"), f("144", "2026-10-21"), f("4", "2026-09-30"), f("424B2", "2026-10-05"), f("FWP", "2026-10-06")])).toEqual([
      ["insiders", "2026-10-21", ["144", "4", "4"]],
      ["offerings", "2026-10-06", ["FWP", "424B2"]],
      ["insiders", "2026-09-30", ["4"]],
    ]);
  });

  it("news keeps its own line, a late notice says so, the rest is other", () => {
    expect(shape([f("8-K", "2026-03-01", { items: ["5.02"] }), f("NT 10-K", "2026-03-02"), f("CORRESP", "2026-03-03")]).map((x) => x[0])).toEqual(["other", "late", "news"]);
  });
});
