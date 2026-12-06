import { describe, expect, it } from "vitest";
import { kpiBroken, kpiSnapshot, validKpiLevel } from "./kpis";
import type { LineKey, Period, StatementSet } from "./secFinancials";

/** A statement set from plain columns (oldest → newest); `null` is a figure the filing doesn't have. */
function set(periods: Period[], lines: Partial<Record<LineKey, (number | null)[]>>): StatementSet {
  return { periods, lines: Object.fromEntries(Object.entries(lines).map(([k, v]) => [k, v!.map((value) => ({ value }))])) };
}

const ENDS = ["2024-12-31", "2025-03-31", "2025-06-30", "2025-09-30", "2025-12-31", "2026-03-31", "2026-06-30", "2026-09-30"];
const LABELS = ["Q4 FY2024", "Q1 FY2025", "Q2 FY2025", "Q3 FY2025", "Q4 FY2025", "Q1 FY2026", "Q2 FY2026", "Q3 FY2026"];
const quarterPeriods = ENDS.map((end, i): Period => ({ end, label: LABELS[i], ...(i === 7 ? { accn: "0000950170-26-000003", form: "10-Q", filed: "2026-10-28" } : {}) }));
const annualPeriods: Period[] = [
  { end: "2024-12-31", label: "FY2024" },
  { end: "2025-12-31", label: "FY2025", accn: "0000950170-26-000001", form: "10-K", filed: "2026-02-10" },
];

// Worked by hand. The last four quarters (Q4 FY2025 … Q3 FY2026) against the four before:
//   revenue 110+115+120+125 = 470 vs 90+95+100+105 = 390 → growth 470/390 − 1 = 20.51 %
//   gross profit 44+46+48+50 = 188 → 188/470 = 40.0 %; operating income 22+23+24+25 = 94 → 20.0 %
//   free cash flow 4×30 − 4×10 = 80 → 80/470 = 17.02 %
//   ROIC 94 × (1 − 21 %) / (equity 300 + long-term debt 100) = 74.26/400 = 18.57 %
//   diluted shares 980 vs 1,000 a year earlier → −2.0 %
//   net debt 100 + 20 − 50 − 10 = 60; EBITDA 94 + 4×5 = 114 → 0.53×
const quarterly = set(quarterPeriods, {
  revenue: [90, 95, 100, 105, 110, 115, 120, 125],
  grossProfit: [36, 38, 40, 42, 44, 46, 48, 50],
  operatingIncome: [18, 19, 20, 21, 22, 23, 24, 25],
  operatingCashFlow: [25, 25, 25, 25, 30, 30, 30, 30],
  capex: [10, 10, 10, 10, 10, 10, 10, 10],
  depreciation: [5, 5, 5, 5, 5, 5, 5, 5],
  dilutedShares: [1010, 1005, 1002, 1000, 995, 990, 985, 980],
  equity: [250, 260, 270, 280, 285, 290, 295, 300],
  longTermDebt: [100, 100, 100, 100, 100, 100, 100, 100],
  currentDebt: [20, 20, 20, 20, 20, 20, 20, 20],
  cash: [40, 40, 40, 40, 45, 45, 50, 50],
  shortTermInvestments: [10, 10, 10, 10, 10, 10, 10, 10],
});
const annual = set(annualPeriods, { revenue: [350, 405], operatingIncome: [70, 84], dilutedShares: [1020, 1003] });

describe("business figures for a thesis", () => {
  it("reads the last 12 months from the latest 10-Q, against the 12 months a year before", () => {
    const k = kpiSnapshot({ annual, quarterly, cik: 1234 })!;
    expect(k).toMatchObject({ cik: 1234, basis: "ttm", label: "Q3 FY2026", end: "2026-09-30", prior: { label: "Q3 FY2025", end: "2025-09-30" } });
    expect(k.filing).toEqual({ accn: "0000950170-26-000003", form: "10-Q", filed: "2026-10-28" });
    expect(k.values).toEqual({
      revenueGrowth: { value: 20.5 },
      grossMargin: { value: 40 },
      operatingMargin: { value: 20 },
      fcfMargin: { value: 17 },
      roic: { value: 18.6 },
      shareChange: { value: -2 },
      netDebtToEbitda: { value: 0.53 },
    });
  });

  it("uses the fiscal year when no quarter is newer than it (a 10-K)", () => {
    const k = kpiSnapshot({ annual, quarterly: set(quarterPeriods.slice(0, 5), { revenue: [90, 95, 100, 105, 110] }) })!;
    expect(k).toMatchObject({ cik: null, basis: "fy", label: "FY2025", prior: { label: "FY2024" }, filing: { form: "10-K" } });
    // 405/350 − 1 = 15.7 %; diluted shares 1,003 vs 1,020 = −1.7 %.
    expect(k.values.revenueGrowth).toEqual({ value: 15.7 });
    expect(k.values.shareChange).toEqual({ value: -1.7 });
    expect(k.values.operatingMargin).toEqual({ value: 20.7 });
  });

  it("falls back to the fiscal year when the last four quarters don't follow each other", () => {
    const gappy = set([...quarterPeriods.slice(0, 5), { end: "2026-09-30", label: "Q3 FY2026" }], { revenue: [90, 95, 100, 105, 110, 125] });
    expect(kpiSnapshot({ annual, quarterly: gappy })!.basis).toBe("fy");
  });

  it("says which figure is missing instead of reading a gap as zero", () => {
    const lines = { ...quarterly.lines };
    const without = (k: LineKey, i = 7) => ({ ...lines, [k]: lines[k]!.map((c, j) => (j === i ? { value: null } : c)) });
    const g = (q: StatementSet) => kpiSnapshot({ annual: set([], {}), quarterly: q })!.values;
    expect(g({ ...quarterly, lines: without("capex") }).fcfMargin).toEqual({ value: null, gap: "cashFlow" });
    expect(g({ ...quarterly, lines: without("longTermDebt") }).roic).toEqual({ value: null, gap: "debt" });
    expect(g({ ...quarterly, lines: without("equity") }).roic).toEqual({ value: null, gap: "equity" });
    expect(g({ ...quarterly, lines: without("longTermDebt") }).netDebtToEbitda).toEqual({ value: null, gap: "debt" });
    expect(g({ ...quarterly, lines: without("cash") }).netDebtToEbitda).toEqual({ value: null, gap: "cash" });
    expect(g({ ...quarterly, lines: without("depreciation", 5) }).netDebtToEbitda).toEqual({ value: null, gap: "ebitda" });
    expect(g({ ...quarterly, lines: without("revenue") }).grossMargin).toEqual({ value: null, gap: "revenue" });
    // No gross profit line: revenue − cost of revenue when that's reported, otherwise a gap.
    const { grossProfit: _gp, ...noGross } = lines;
    expect(g({ ...quarterly, lines: noGross }).grossMargin).toEqual({ value: null, gap: "grossProfit" });
    expect(g({ ...quarterly, lines: { ...noGross, costOfRevenue: Array(8).fill({ value: 60 }) } }).grossMargin).toEqual({ value: 48.9 }); // (470 − 240)/470
    // A missing current debt or short-term investments isn't required (net debt 100 − 50 = 50 → 0.44×).
    const { currentDebt: _cd, shortTermInvestments: _sti, ...noShort } = lines;
    expect(g({ ...quarterly, lines: noShort }).netDebtToEbitda).toEqual({ value: 0.44 });
  });

  it("needs a year earlier for growth and the share count", () => {
    const four = set(quarterPeriods.slice(4), Object.fromEntries(Object.entries(quarterly.lines).map(([k, v]) => [k, v!.slice(4).map((c) => c.value)])));
    const v = kpiSnapshot({ annual: set([], {}), quarterly: four })!.values;
    expect(v.revenueGrowth).toEqual({ value: null, gap: "priorYear" });
    expect(v.shareChange).toEqual({ value: null, gap: "priorYear" });
    expect(v.grossMargin).toEqual({ value: 40 });
  });

  it("refuses a ratio over a zero or negative base", () => {
    const losses = set(quarterPeriods, { ...Object.fromEntries(Object.entries(quarterly.lines).map(([k, v]) => [k, v!.map((c) => c.value)])), operatingIncome: Array(8).fill(-10), revenue: [0, 0, 0, 0, 110, 115, 120, 125] });
    const v = kpiSnapshot({ annual: set([], {}), quarterly: losses })!.values;
    expect(v.revenueGrowth).toEqual({ value: null, gap: "negativeBase" });
    expect(v.netDebtToEbitda).toEqual({ value: null, gap: "negativeEbitda" }); // −40 + 20
    expect(v.operatingMargin).toEqual({ value: -8.5 }); // a loss is a figure, not a gap
  });

  it("has nothing to say without any period", () => {
    expect(kpiSnapshot({ annual: set([], {}), quarterly: set([], {}) })).toBeNull();
  });

  it("counts a line as crossed only past it, and bounds what can be typed", () => {
    expect(kpiBroken(9.9, "above", 10)).toBe(true);
    expect(kpiBroken(10, "above", 10)).toBe(false);
    expect(kpiBroken(3.01, "below", 3)).toBe(true);
    expect(kpiBroken(-5, "below", -4)).toBe(false);
    expect(validKpiLevel("grossMargin", -20)).toBe(true);
    expect(validKpiLevel("grossMargin", 1001)).toBe(false);
    expect(validKpiLevel("netDebtToEbitda", 101)).toBe(false);
    expect(validKpiLevel("roic", Number.NaN)).toBe(false);
  });
});
