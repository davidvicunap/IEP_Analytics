import { describe, expect, it } from "vitest";
import reference from "./__fixtures__/dcf-reference.json";
import { impliedRevenueGrowth, makerDefaults, runDcf, type MakerAssumptions, type MakerBase } from "./dcfModel";
import {
  driverIssues, runScenario, scenarioDefaults, scenarioHistory, sensitivity, sharedIssues, toAssumptions, weightedValue,
  SCENARIOS, type Drivers, type ScenarioSet, type Shared,
} from "./dcfScenarios";
import type { LineKey, Period, StatementSet } from "./secFinancials";

// Small enough to check by hand: 100 shares at $9, debt 100, cash 50.
// WACC = 90 % × (4 % + 1 × 5 %) + 10 % × 6 % × (1 − 25 %) = 8.1 % + 0.45 % = 8.55 %.
const base: MakerBase = { revenue0: 1000, marketCap: 900, price: 9, debt: 100, cash: 50 };
const shared: Shared = { margin0: 0.2, daPct: 0.05, taxRate: 0.25, rf: 0.04, beta: 1, erp: 0.05, costOfDebt: 0.06 };
const flat: Drivers = { growth1: 0, marginN: 0.2, reinvestment: 0, terminalGrowth: 0, probability: 1 / 3 };
const W = 0.0855;
const set = (d: Partial<Record<"bear" | "base" | "bull", Partial<Drivers>>> = {}, s: Partial<Shared> = {}): ScenarioSet => ({
  shared: { ...shared, ...s },
  drivers: {
    bear: { ...flat, probability: 0.25, ...d.bear },
    base: { ...flat, probability: 0.5, ...d.base },
    bull: { ...flat, probability: 0.25, ...d.bull },
  },
});
const value = (o: ReturnType<typeof runScenario>) => {
  if (!o.ok) throw new Error(o.issue);
  return o.perShare;
};

describe("from four drivers to the yearly assumptions", () => {
  it("fades growth toward terminal growth and moves the margin to its target in a straight line", () => {
    const a = toAssumptions({ ...shared, margin0: 0.2 }, { growth1: 0.1, marginN: 0.3, reinvestment: 0.4, terminalGrowth: 0.015, probability: 1 });
    // 10 % − 1.7 points a year; 20 % → 30 % in five equal steps.
    a.growth.forEach((g, k) => expect(g).toBeCloseTo([0.1, 0.083, 0.066, 0.049, 0.032][k], 12));
    a.ebitMargin.forEach((m, k) => expect(m).toBeCloseTo([0.22, 0.24, 0.26, 0.28, 0.3][k], 12));
    expect(a).toMatchObject({ terminal: "gordon", midYear: true, waccOverride: null, terminalGrowth: 0.015, nwcPct: [0, 0, 0, 0, 0] });
  });

  it("reinvests the stated share of after-tax operating income: FCFF = NOPAT × (1 − rate)", () => {
    const r = runDcf(base, toAssumptions(shared, { growth1: 0.08, marginN: 0.25, reinvestment: 0.35, terminalGrowth: 0.02, probability: 1 }));
    if (!r.ok) throw new Error(r.issue);
    for (const y of r.result.years) expect(y.fcff).toBeCloseTo(y.nopat * 0.65, 9);
  });

  it("values a business that never changes as a perpetuity of its after-tax profit", () => {
    // FCFF 150 a year forever: mid-year flows for five years, then 150 ÷ WACC at the end of year 5.
    const v = 1 / (1 + W);
    const ev = (150 / W) * ((1 + W) ** 0.5 * (1 - v ** 5) + v ** 5);
    expect(value(runScenario(base, set(), "base"))).toBeCloseTo((ev - 50) / 100, 9);
    expect(runScenario(base, set(), "base")).toMatchObject({ wacc: expect.closeTo(W, 12) });
  });
});

describe("reverse and forward DCF agree", () => {
  for (const c of reference.cases) {
    it(`${c.symbol}: the growth today's price implies gives back today's price`, () => {
      const b = c.base as MakerBase;
      const a = { ...(c.assumptions as MakerAssumptions), terminal: "gordon" as const };
      const { g } = impliedRevenueGrowth(b, a);
      expect(g).not.toBeNull();
      const r = runDcf(b, { ...a, growth: a.growth.map(() => g!) });
      if (!r.ok) throw new Error(r.issue);
      expect(r.result.perShare / b.price - 1).toBeCloseTo(0, 8);
    });
  }

  it("on a scenario's own assumptions too", () => {
    const a = toAssumptions(shared, { growth1: 0.06, marginN: 0.24, reinvestment: 0.3, terminalGrowth: 0.02, probability: 1 });
    const { g } = impliedRevenueGrowth(base, a);
    const r = runDcf(base, { ...a, growth: a.growth.map(() => g!) });
    if (!r.ok) throw new Error(r.issue);
    expect(r.result.perShare).toBeCloseTo(base.price, 6);
  });
});

describe("weighting the scenarios", () => {
  const s = set({ bear: { growth1: -0.05, marginN: 0.15 }, bull: { growth1: 0.15, marginN: 0.25, terminalGrowth: 0.02 } });
  const outcomes = Object.fromEntries(SCENARIOS.map((k) => [k, runScenario(base, s, k)])) as Record<(typeof SCENARIOS)[number], ReturnType<typeof runScenario>>;

  it("adds up probability × value per share, and compares it with the price", () => {
    const v = SCENARIOS.map((k) => value(outcomes[k]));
    expect(v[0]).toBeLessThan(v[1]);
    expect(v[1]).toBeLessThan(v[2]);
    const w = weightedValue(base, s, outcomes);
    expect(w).toEqual({ ok: true, perShare: expect.closeTo(0.25 * v[0] + 0.5 * v[1] + 0.25 * v[2], 9), upside: expect.closeTo((0.25 * v[0] + 0.5 * v[1] + 0.25 * v[2]) / 9 - 1, 9) });
  });

  it("refuses probabilities that don't add up to 100 %", () => {
    const off = set({ bear: { probability: 0.3 } });
    expect(weightedValue(base, off, outcomes)).toEqual({ ok: false, issue: "probabilities", sum: expect.closeTo(1.05, 12) });
  });

  it("refuses a weighted value when a scenario can't run, and says which", () => {
    const bad = set({ bull: { terminalGrowth: 0.09 } }); // above the 8.55 % WACC
    const o = Object.fromEntries(SCENARIOS.map((k) => [k, runScenario(base, bad, k)])) as typeof outcomes;
    expect(o.bull).toEqual({ ok: false, issue: "rateBelowGrowth", wacc: expect.closeTo(W, 12) });
    expect(weightedValue(base, bad, o)).toEqual({ ok: false, issue: "scenario", failed: ["bull"] });
  });
});

describe("inputs the model can't mean", () => {
  it("names missing and out-of-range fields", () => {
    expect(driverIssues({ growth1: Number.NaN, marginN: 1.2, reinvestment: 0.3, terminalGrowth: 0.02, probability: 0.5 })).toEqual({ growth1: "missing", marginN: "range" });
    expect(driverIssues({ ...flat, probability: null })).toEqual({ probability: "missing" });
    expect(sharedIssues({ ...shared, taxRate: 0.7, beta: null })).toEqual({ taxRate: "range", beta: "missing" });
    expect(runScenario(base, set({ base: { growth1: 2 } }), "base")).toEqual({ ok: false, issue: "inputs", wacc: null });
  });

  it("refuses a WACC at or below zero", () => {
    // Cost of equity −2 % − 1 × 20 % = −22 %.
    expect(runScenario(base, set({}, { rf: -0.02, beta: -1, erp: 0.2 }), "base")).toMatchObject({ ok: false, issue: "badRate" });
  });
});

describe("sensitivity to WACC and terminal growth", () => {
  it("is a 5 × 5 grid around the scenario, its middle cell the scenario's own value", () => {
    const s = set({ base: { growth1: 0.05, marginN: 0.22, reinvestment: 0.2, terminalGrowth: 0.02 } });
    const t = sensitivity(base, s)!;
    expect(t.waccs.map((w) => Math.round((w - W) * 1e4))).toEqual([-100, -50, 0, 50, 100]);
    expect(t.growths.map((g) => Math.round(g * 1e4))).toEqual([100, 150, 200, 250, 300]);
    expect(t.cells[2][2]).toBeCloseTo(value(runScenario(base, s, "base")), 9);
    // Higher WACC, lower value; higher terminal growth, higher value.
    for (const row of t.cells) for (let j = 1; j < 5; j++) expect(row[j]!).toBeLessThan(row[j - 1]!);
    for (let i = 1; i < 5; i++) expect(t.cells[i][2]!).toBeGreaterThan(t.cells[i - 1][2]!);
  });

  it("leaves blank the cells where terminal growth reaches the WACC", () => {
    const t = sensitivity(base, set({ base: { terminalGrowth: 0.07 } }))!;
    // WACC 7.55 % against growth 8 %: no value; against 6 %: a value.
    expect(t.cells[4][0]).toBeNull();
    expect(t.cells[0][0]).not.toBeNull();
  });
});

// ---- Defaults from the company's own history ------------------------------------------------

function annual(rev: number[], oi: number[]): StatementSet {
  const periods: Period[] = rev.map((_, i) => ({ end: `${2020 + i}-12-31`, label: `FY${2020 + i}` }));
  const lines: Partial<Record<LineKey, { value: number | null }[]>> = { revenue: rev.map((value) => ({ value })), operatingIncome: oi.map((value) => ({ value })) };
  return { periods, lines };
}

describe("the company's own range", () => {
  it("finds the slowest and fastest growth and the lowest and highest margin of the last five years", () => {
    // Growth: 10 %, −5 %, 30 %, 2 %, 80 % (FY2021 … FY2025); margins over FY2021 … FY2025.
    const h = scenarioHistory(annual([100, 110, 104.5, 135.85, 138.567, 249.4206], [9, 11, 8, 20, 25, 60]));
    expect(h.growth).toEqual({ min: { value: expect.closeTo(-0.05, 12), label: "FY2022" }, max: { value: expect.closeTo(0.8, 12), label: "FY2025" } });
    expect(h.margin!.min).toEqual({ value: expect.closeTo(8 / 104.5, 12), label: "FY2022" });
    expect(h.margin!.max).toEqual({ value: expect.closeTo(60 / 249.4206, 12), label: "FY2025" });
    expect([h.from, h.to]).toEqual(["FY2021", "FY2025"]);
  });

  it("needs three years to call it a range", () => {
    expect(scenarioHistory(annual([100, 110, 120], [10, 11, 12])).growth).toBeNull();
  });
});

describe("starting scenarios", () => {
  const b: MakerBase = { revenue0: 1000, marketCap: 5000, price: 50, debt: 200, cash: 100 };
  const data = { revenue: 1000, ebit: 200, da: 50, capex: 110, incomeTax: 40, pretaxIncome: 200, interestExpense: 10, revenueCagr5: 0.12, rf: 0.042, erp: 0.05, beta: 1.1 };
  const { assumptions } = makerDefaults(data, b);

  it("takes base from the DCF's defaults and bear/bull from the company's history, capped", () => {
    const h = { growth: { min: { value: 0.03, label: "FY2023" }, max: { value: 0.9, label: "FY2025" } }, margin: { min: { value: 0.14, label: "FY2022" }, max: { value: 0.24, label: "FY2025" } }, from: "FY2021", to: "FY2025" };
    const { set: s, sources } = scenarioDefaults(assumptions, data, h);
    expect(s.drivers.base).toMatchObject({ growth1: 0.12, marginN: 0.2, terminalGrowth: 0.025, probability: 0.5 });
    // Reinvestment: (capex 110 − D&A 50) ÷ revenue ÷ (margin 20 % × (1 − tax 20 %)) = 6 % ÷ 16 % = 37.5 %.
    expect(s.drivers.base.reinvestment).toBeCloseTo(0.375, 4);
    expect(s.drivers.bear).toMatchObject({ growth1: 0.03, marginN: 0.14, terminalGrowth: 0.02, probability: 0.25 });
    expect(s.drivers.bull).toMatchObject({ growth1: 0.6, marginN: 0.24, terminalGrowth: 0.03, probability: 0.25 });
    expect(sources.bull.growth1).toEqual({ kind: "fastest", label: "FY2025", raw: 0.9, capped: true });
    expect(sources.bear.marginN).toEqual({ kind: "lowest", label: "FY2022", raw: 0.14, capped: false });
    expect(sources.base.growth1).toEqual({ kind: "cagr5" });
    expect(SCENARIOS.reduce((t, k) => t + s.drivers[k].probability, 0)).toBeCloseTo(1, 12);
  });

  it("never lets bear beat base or bull trail it", () => {
    const h = { growth: { min: { value: 0.15, label: "FY2023" }, max: { value: 0.2, label: "FY2025" } }, margin: { min: { value: 0.1, label: "FY2022" }, max: { value: 0.18, label: "FY2024" } }, from: "FY2021", to: "FY2025" };
    const { set: s, sources } = scenarioDefaults(assumptions, data, h);
    expect(s.drivers.bear.growth1).toBe(0.12); // its slowest year (15 %) beat base: base stands
    expect(sources.bear.growth1).toEqual({ kind: "cagr5" });
    expect(s.drivers.bull.marginN).toBe(0.2); // its best margin (18 %) is below today's
  });

  it("without history, spreads ±5 points of growth and ±3 of margin, and says it's a convention", () => {
    const { set: s, sources } = scenarioDefaults(assumptions, { ...data, capex: null }, null);
    expect(s.drivers.bear).toMatchObject({ growth1: 0.07, marginN: 0.17, reinvestment: 0 });
    expect(s.drivers.bull).toMatchObject({ growth1: 0.17, marginN: 0.23 });
    expect(sources.bear.growth1).toEqual({ kind: "convention" });
    expect(sources.base.reinvestment).toEqual({ kind: "convention" });
  });
});
