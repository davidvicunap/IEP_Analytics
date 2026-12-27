import { describe, expect, it } from "vitest";
import type { FinancialsPayload } from "./financials";
import { addVs, kpiLine, linesOfChart, metricLine, readingOf, readLineId, readVs, segmentLine, shownPoints, usable, writeVs, type KpiHistory } from "./metricSeries";
import type { Cell, LineKey, StatementSet } from "./secFinancials";
import type { SegmentHistory } from "./segmentHistory";

const set = (ends: string[], lines: Partial<Record<LineKey, (number | null)[]>>, label = (e: string) => `FY${e.slice(0, 4)}`): StatementSet =>
  ({
    periods: ends.map((end) => ({ end, label: label(end), accn: `a-${end}`, form: "10-K", filed: end })),
    lines: Object.fromEntries(Object.entries(lines).map(([k, vs]) => [k, vs!.map((value): Cell => ({ value }) as Cell)])),
  }) as unknown as StatementSet;
const YEARS = ["2022-12-31", "2023-12-31", "2024-12-31", "2025-12-31"];
const fin = {
  symbol: "ACME",
  type: "general",
  annual: set(YEARS, { revenue: [100, 120, null, 200], operatingIncome: [10, 24, 30, 50], equity: [50, 60, -5, 80], longTermDebt: [50, 60, 60, 20], epsDiluted: [1, -1, 2, 3] }),
  quarterly: set([], {}),
} as unknown as FinancialsPayload;
const values = (line: Parameters<typeof metricLine>[1], mode: Parameters<typeof metricLine>[3] = "values") => metricLine(fin, line, "annual", mode).points.map((p) => (p.value === null ? null : +p.value.toFixed(6)));

describe("a metric over time", () => {
  it("is the statement's own figure, or the catalogue's formula, with no value where a figure is missing", () => {
    expect(values("revenue")).toEqual([100, 120, null, 200]);
    expect(values("operatingMargin")).toEqual([0.1, 0.2, null, 0.25]);
    // Operating income × (1 − 21 %) ÷ (equity + long-term debt); equity below zero gives none.
    expect(values("roic")).toEqual([0.079, 0.158, null, 0.395]);
    expect(metricLine(fin, "roic", "annual", "values").unit).toBe("pct");
  });

  it("reads as change on the year before, or as a share of revenue, when that means something", () => {
    expect(values("revenue", "growth")).toEqual([null, 0.2, null, null]);
    expect(metricLine(fin, "revenue", "annual", "growth").unit).toBe("pct");
    expect(values("epsDiluted", "growth")).toEqual([null, -2, null, 0.5]); // from a loss: none
    expect(values("operatingIncome", "common")).toEqual([0.1, 0.2, null, 0.25]);
    // A margin is a ratio already, in every reading; earnings per share have no share of revenue.
    expect([readingOf("operatingMargin", "pct", "growth"), readingOf("epsDiluted", "perShare", "common"), readingOf("revenue", "usd", "common")]).toEqual(["values", "values", "values"]);
  });

  it("says nothing of a bank's margins, nor of a quarter's return on capital", () => {
    expect(usable("grossMargin", "bank", "annual")).toBe(false);
    expect(usable("roic", "general", "quarterly")).toBe(false);
    expect(usable("roic", "general", "ttm")).toBe(true);
    expect(metricLine({ ...fin, type: "bank" }, "grossMargin", "annual", "values").points.every((p) => p.value === null)).toBe(true);
  });

  it("names each point the way the address does, and keeps the report behind it", () => {
    const { points } = metricLine(fin, "revenue", "annual", "values");
    expect(points.map((p) => p.back)).toEqual([3, 2, 1, 0]);
    expect(points[3]).toMatchObject({ label: "FY2025", accn: "a-2025-12-31", derived: false });
    expect(metricLine(fin, "operatingMargin", "annual", "values").points[3].derived).toBe(true);
  });

  it("shows the years asked for, without the empty ones before its first figure", () => {
    const s = metricLine({ ...fin, annual: set(YEARS, { capex: [null, null, 5, 6] }) }, "capex", "annual", "values");
    expect(shownPoints(s, "annual", "10").points.map((p) => p.label)).toEqual(["FY2024", "FY2025"]);
    const broken = { ...s, points: metricLine(fin, "revenue", "annual", "values").points, breaks: [{ i: 3, accn: "x", why: "renamed" as const, from: "A", to: "B" }] };
    expect(shownPoints(broken, "annual", "10").breaks[0].i).toBe(3);
  });
});

describe("a segment over time", () => {
  const view = (v: (number | null)[], base: (number | null)[], i?: number) => ({ points: v.map((x, k) => (x === null ? null : { v: x, accn: `a${k}`, base: base[k] })), breaks: i === undefined ? [] : [{ i, accn: "a2", why: "restated" as const, period: "FY2024", was: 1, now: 2 }] });
  const none = { points: [], breaks: [] };
  const h = {
    annual: { periods: YEARS.map((end) => ({ start: "", end, label: `FY${end.slice(0, 4)}` })) },
    quarterly: { periods: [] },
    lines: [
      { id: "segments:Cloud", kind: "segments", member: "Cloud", label: "Cloud", formerly: [], item: false, annual: view([40, 60, 50, 80], [null, 40, null, 50], 2), quarterly: none },
      { id: "profit:Cloud", kind: "profit", member: "Cloud", label: "Cloud", formerly: [], item: false, annual: view([10, 12, 10, 20], [null, 10, null, 10], 2), quarterly: none },
    ],
  } as unknown as SegmentHistory;
  const of = (id: Parameters<typeof segmentLine>[2], mode: Parameters<typeof segmentLine>[4]) => segmentLine("ACME", h, id, "annual", mode, fin)!.points.map((p) => p.value);

  it("grows only on its own basis: no change across a break", () => {
    expect(of("segments:Cloud", "growth")).toEqual([null, 0.5, null, 0.6000000000000001]);
    expect(segmentLine("ACME", h, "segments:Cloud", "annual", "values", fin)!.breaks).toHaveLength(1);
  });
  it("is a share of the company's revenue, and its profit a margin on its own", () => {
    expect(of("segments:Cloud", "common")).toEqual([0.4, 0.5, null, 0.4]);
    expect(of("profit:Cloud", "common")).toEqual([0.25, 0.2, 0.2, 0.25]);
  });
  it("is nothing when the company has no such line", () => {
    expect(segmentLine("ACME", h, "segments:Nope", "annual", "values", fin)).toBeNull();
  });
});

it("a figure from a report's text keeps its sentence, and reads by year for the last 12 months", () => {
  const k = {
    annual: { periods: [{ start: "", end: "2025-12-31", label: "FY2025" }] },
    quarterly: { periods: [{ start: "", end: "2026-03-31", label: "Q1 FY2026" }] },
    lines: [{ id: "kpi:azure-revenue", measure: "growth", unit: "pct", label: "Azure revenue", formerly: [], annual: { points: [{ v: 0.41, accn: "k", base: null, q: "Azure revenue increased 41%.", b: 12 }], breaks: [] }, quarterly: { points: [null], breaks: [] } }],
  } as unknown as KpiHistory;
  expect(kpiLine("MSFT", k, "kpi:azure-revenue", "ttm")!.points).toEqual([{ label: "FY2025", end: "2025-12-31", value: 0.41, accn: "k", derived: false, back: 0, quote: "Azure revenue increased 41%.", block: 12 }]);
  expect(kpiLine("MSFT", k, "kpi:azure-revenue", "quarterly")!.points[0].value).toBeNull();
});

describe("a chart in the address", () => {
  it("reads and writes the lines beside the first, keeping each one's place and so its colour", () => {
    const vs = readVs("KO,,~operatingIncome,NVDA~segments:Graphics");
    expect(vs).toEqual([{ symbol: "KO", line: null }, null, { symbol: null, line: "operatingIncome" }, { symbol: "NVDA", line: "segments:Graphics" }]);
    expect(writeVs(vs)).toBe("KO,,~operatingIncome,NVDA~segments:Graphics");
    expect(linesOfChart("MSFT", { line: "revenue", vs }).map((l) => [l.symbol, l.line, l.slot])).toEqual([["MSFT", "revenue", 0], ["KO", "revenue", 1], ["MSFT", "operatingIncome", 3], ["NVDA", "segments:Graphics", 4]]);
    expect(writeVs([{ symbol: "KO", line: null }, null, null])).toBe("KO");
  });

  it("drops what it can't read", () => {
    expect(readVs("../x,KO,~nope,1BAD")).toEqual([null, { symbol: "KO", line: null }]);
    expect(readVs(null)).toEqual([]);
    expect(readVs("KO,NVDA,JPM,ORCL,V,MA")).toHaveLength(4);
    expect([readLineId("roic"), readLineId("segments:<x>"), readLineId("kpi:azure-revenue"), readLineId("nope")]).toEqual(["roic", null, "kpi:azure-revenue", null]);
  });

  it("adds to the first free place, never twice and never a sixth", () => {
    const ask = { line: "revenue" as const, vs: readVs("KO,,NVDA") };
    expect(writeVs(addVs("MSFT", ask, { symbol: "JPM", line: null })!)).toBe("KO,JPM,NVDA");
    expect(addVs("MSFT", ask, { symbol: "KO", line: "revenue" })).toBeNull();
    expect(addVs("MSFT", ask, { symbol: "MSFT", line: null })).toBeNull();
    expect(addVs("MSFT", { line: "revenue", vs: readVs("KO,NVDA,JPM,ORCL") }, { symbol: "V", line: null })).toBeNull();
  });

  it("shows a company once when you move to one that was beside it", () => {
    expect(linesOfChart("KO", { line: "revenue", vs: readVs("KO,NVDA") }).map((l) => l.symbol)).toEqual(["KO", "NVDA"]);
  });
});
