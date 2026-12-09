import { describe, expect, it } from "vitest";
import { axisTicks, capitalYears, lastRun, managementSummary } from "./management";
import type { StatementSet } from "./secFinancials";

const B = 1e9;
const set = (n: number): StatementSet => {
  const periods = Array.from({ length: n }, (_, i) => ({ end: `${2013 + i}-12-31`, label: `FY${2013 + i}` }));
  const line = (f: (i: number) => number | null) => periods.map((_, i) => ({ value: f(i) }));
  return {
    periods,
    lines: {
      operatingCashFlow: line((i) => (10 + i) * B),
      capex: line(() => 3 * B),
      acquisitions: line((i) => (i === 5 ? 4 * B : null)),
      dividendsPaid: line(() => 2 * B),
      buybacks: line(() => 1 * B),
      debtIssued: line(() => null),
      debtRepaid: line(() => 0.5 * B),
      stockComp: line(() => 0.5 * B),
      dilutedShares: line((i) => 1000e6 - i * 5e6),
      operatingIncome: line((i) => (8 + i) * B),
      pretaxIncome: line((i) => (8 + i) * B),
      incomeTax: line((i) => (8 + i) * 0.2 * B),
      depreciation: line(() => 2 * B),
    },
  };
};

describe("management report card", () => {
  it("takes the last ten fiscal years, oldest first, leaving out figures we projected", () => {
    const s = set(12);
    s.lines.operatingCashFlow![11] = { value: 99 * B, derived: "projection" };
    const y = capitalYears(s);
    expect(y.map((x) => x.label)).toEqual(["FY2015", "FY2016", "FY2017", "FY2018", "FY2019", "FY2020", "FY2021", "FY2022", "FY2023", "FY2024"]);
    expect(y[0].operatingCashFlow).toBe(12 * B);
    expect(y[9].operatingCashFlow).toBeNull();
    expect(y[3].acquisitions).toBe(4 * B);
  });

  it("sums where the cash went, the return on money reinvested, the share change and stock pay", () => {
    const m = managementSummary(set(10));
    if (!m.uses.ok || !m.roiic.ok || !m.shares.ok || !m.stockPay.ok) throw new Error("expected every figure");
    const ocf = (10 + 19) * 5 * B; // 10 … 19 billion
    expect(m.uses.value.ocf).toBe(ocf);
    expect(m.uses.value.totals).toEqual({ capex: 30 * B, acquisitions: 4 * B, dividends: 20 * B, buybacks: 10 * B });
    expect(m.uses.value.netDebt).toBe(-5 * B);
    // NOPAT grows by 5 × 0.8 = 4B from FY2017 to FY2022; reinvested in FY2018–FY2022: 5 × (3 − 2) + the 4B FY2018 acquisition = 9B.
    expect(m.roiic.value.value).toBeCloseTo(4 / 9, 12);
    expect(m.shares.value.value).toBeCloseTo((955 / 1000) ** (1 / 9) - 1, 12);
    expect(m.stockPay.value.value).toBeCloseTo(5 / (ocf / B - 30), 12);
    expect(m.buybacksToStockPay).toBe(2);
    expect([m.untagged, m.debtTagged]).toEqual([[], true]);
  });

  it("sums consecutive years only, and names the years capital spending is missing", () => {
    const s = set(10);
    s.lines.operatingCashFlow![2] = { value: null };
    s.lines.capex![4] = { value: null };
    s.lines.capex![5] = { value: null };
    const m = managementSummary(s);
    expect(m.cash.map((y) => y.label)).toEqual(["FY2016", "FY2017", "FY2018", "FY2019", "FY2020", "FY2021", "FY2022"]);
    expect(m.capexGaps).toEqual(["FY2017", "FY2018"]);
    expect(m.stockPayWindow).toEqual({ from: "FY2019", to: "FY2022" });
    expect(lastRun(m.years, (y) => y.label === "nope")).toEqual([]);
  });

  it("names the uses and the debt no year gives, rather than reading them as zero", () => {
    const s = set(10);
    s.lines.acquisitions = s.lines.capex!.map(() => ({ value: null }));
    s.lines.debtRepaid = s.lines.capex!.map(() => ({ value: null }));
    const m = managementSummary(s);
    expect([m.untagged, m.debtTagged]).toEqual([["acquisitions"], false]);
  });

  it("names the years each measure covers", () => {
    const s = set(10);
    s.lines.dilutedShares![0] = { value: null };
    const m = managementSummary(s);
    expect(m.sharesWindow).toEqual({ from: "FY2014", to: "FY2022" });
    expect(m.stockPayWindow).toEqual({ from: "FY2013", to: "FY2022" });
    if (m.roiic.ok) expect([m.roiic.value.from, m.roiic.value.to]).toEqual(["FY2017", "FY2022"]);
  });

  it("says why instead of a number when the years are too few", () => {
    const m = managementSummary(set(2));
    expect(m.uses).toEqual({ ok: false, reason: "too_short" });
    expect(m.roiic).toEqual({ ok: false, reason: "too_short" });
    expect(m.roiicWhy).toBe("too_short");
  });

  it("tells a missing figure from money not reinvested, and negative free cash flow from none", () => {
    const gap = set(10);
    gap.lines.depreciation![7] = { value: null };
    expect(managementSummary(gap).roiicWhy).toBe("missing");
    const shrink = set(10);
    shrink.lines.depreciation = shrink.lines.capex!.map(() => ({ value: 5 * B }));
    expect(managementSummary(shrink).roiicWhy).toBe("not_reinvested");
    const burn = set(10);
    burn.lines.capex = burn.lines.capex!.map(() => ({ value: 40 * B }));
    const b = managementSummary(burn);
    expect([b.stockPay.ok, b.stockPayWhy, b.stockPayWindow, b.buybacksToStockPay]).toEqual([false, "negative_fcf", null, null]);
    const none = set(10);
    none.lines.stockComp = none.lines.capex!.map(() => ({ value: null }));
    expect(managementSummary(none).stockPayWhy).toBe("missing");
  });

  it("puts gridlines on round steps from zero (or below) past the top", () => {
    expect(axisTicks(0, 12.3e9)).toEqual([0, 5e9, 10e9, 15e9]);
    expect(axisTicks(-2e9, 12e9)).toEqual([-5e9, 0, 5e9, 10e9, 15e9]);
    expect(axisTicks(0, 10)).toEqual([0, 2.5, 5, 7.5, 10]);
    expect(axisTicks(0, 0)).toEqual([0]);
  });
});
