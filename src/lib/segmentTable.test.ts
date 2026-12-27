import { describe, expect, it } from "vitest";
import type { FinancialsPayload } from "./financials";
import type { SegmentHistory, SegmentLine } from "./segmentHistory";
import { kindsOf, segmentSays, segmentTable } from "./segmentTable";

const YEARS = [2021, 2022, 2023, 2024, 2025];
const periods = YEARS.map((y) => ({ start: `${y}-01-01`, end: `${y}-12-31`, label: `FY${y}` }));
const fin = (revenue: (number | null)[]) =>
  ({ symbol: "ACME", type: "general", annual: { periods: periods.map((p) => ({ ...p, accn: "k" })), lines: { revenue: revenue.map((value) => ({ value })) } }, quarterly: { periods: [], lines: {} } }) as unknown as FinancialsPayload;
const line = (id: string, v: (number | null)[], over: Partial<SegmentLine> = {}, breakAt?: number) =>
  ({
    id, kind: id.split(":")[0], member: id.split(":")[1], label: id.split(":")[1], formerly: [], item: false,
    annual: { points: v.map((x, i) => (x === null ? null : { v: x, accn: "k", base: v[i - 1] ?? null })), breaks: breakAt === undefined ? [] : [{ i: breakAt, accn: "k", why: "restated", period: "FY2023", was: 1, now: 2 }] },
    quarterly: { points: [], breaks: [] }, ...over,
  }) as unknown as SegmentLine;
const history = (...lines: SegmentLine[]) => ({ annual: { periods }, quarterly: { periods: [] }, lines }) as unknown as SegmentHistory;
const table = (h: SegmentHistory, revenue: (number | null)[], mode: "values" | "common" | "growth" = "values", years: "5" | "10" = "10") => segmentTable(h, fin(revenue), "segments", "annual", years, mode);

const REV = [100, 110, 120, 130, 200];
describe("the segments table", () => {
  it("shows the lines it still reports, puts away the ones it stopped, and the profit beside them", () => {
    const t = table(history(line("segments:Cloud", [40, 50, 60, 70, 130]), line("segments:Devices", [60, 60, 60, 60, 70]), line("segments:Phones", [null, 5, 5, null, null]), line("profit:Cloud", [1, 2, 3, 4, 5])), REV);
    expect(t.periods.map((p) => p.label)).toEqual(periods.map((p) => p.label));
    expect([t.rows, t.old, t.profit].map((x) => x.map((r) => r.line.id))).toEqual([["segments:Cloud", "segments:Devices"], ["segments:Phones"], ["profit:Cloud"]]);
    expect(t.total).toEqual(REV);
    expect(kindsOf(history(line("products:A", [1, 1, 1, 1, 1]), line("segments:B", [1, 1, 1, 1, 1])))).toEqual(["segments", "products"]);
  });

  it("starts at the first year with a figure", () => {
    expect(table(history(line("segments:Cloud", [null, null, 60, 70, 130])), REV).periods[0].label).toBe("FY2023");
  });

  it("says what the lines leave out, once it's more than rounding", () => {
    expect(table(history(line("segments:Cloud", [90, 100, 110, 120, 190])), REV).rest).toEqual([10, 10, 10, 10, 10]);
    expect(table(history(line("segments:Cloud", [90, 100, 110, 120, 190])), REV, "common").rest?.[4]).toBeCloseTo(0.05);
    expect(table(history(line("segments:Cloud", [100, 110, 119.8, 130, 200])), REV).rest).toBeNull();
    expect(table(history(line("segments:Cloud", [90, 100, 110, 120, 190])), REV, "growth").rest).toBeNull();
  });

  it("a line with no figure in the middle isn't zero: what's left out can't be told that year", () => {
    const t = table(history(line("segments:Cloud", [40, 50, 60, 70, 100]), line("segments:Devices", [50, 50, null, 50, 90])), REV);
    expect(t.rest).toEqual([10, 10, null, 10, 10]);
  });

  it("says when the lines overlap, and leaves the remainder out", () => {
    const t = table(history(line("segments:Cloud", [90, 100, 110, 120, 190]), line("segments:AI", [50, 50, 50, 50, 90])), REV);
    expect(t.overlap).toBe(true);
    expect(t.rest).toBeNull();
  });
});

describe("what it says in words", () => {
  const h = history(line("segments:Cloud", [40, 50, 60, 70, 130]), line("segments:Devices", [60, 60, 60, 60, 30]), line("segments:Tiny", [1, 1, 1, 1, 9]), line("segments:Corp", [1, 1, 1, 1, 90], { item: true }));
  it("the largest, the fastest and the one that shrank, over the same three years", () => {
    const s = segmentSays(h, fin(REV), "segments");
    expect(s.largest).toMatchObject({ line: { id: "segments:Cloud" }, share: 0.65, year: "FY2025" });
    expect(s.fastest).toMatchObject({ line: { id: "segments:Cloud" }, from: "FY2022", to: "FY2025" });
    expect(s.fastest!.rate).toBeCloseTo((130 / 50) ** (1 / 3) - 1);
    expect(s.shrank).toMatchObject({ line: { id: "segments:Devices" } });
  });
  it("never across a break: the stretch starts after it", () => {
    expect(segmentSays(history(line("segments:Cloud", [40, 50, 60, 70, 130], {}, 3)), fin(REV), "segments").fastest).toMatchObject({ from: "FY2024", rate: 130 / 70 - 1 });
    expect(segmentSays(history(line("segments:Cloud", [40, 50, 60, 70, 130], {}, 4)), fin(REV), "segments").fastest).toBeNull();
  });
  it("nothing without revenue to measure against", () => {
    expect(segmentSays(h, fin([1, 1, 1, 1, null]), "segments")).toEqual({ largest: null, fastest: null, shrank: null });
  });
});
