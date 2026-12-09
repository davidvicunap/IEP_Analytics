import { describe, expect, it } from "vitest";
import {
  changed,
  conditionMeasures,
  decileOf,
  directionMeasures,
  explainChange,
  groupMedian,
  looksLikeSplit,
  MIN_BUCKET,
  newestFiling,
  partMeasures,
  priceScore,
  scoreUniverse,
  shareBelow,
  snapshotParts,
  trackRecord,
  type QuarterFigures,
  type Snapshot,
} from "./condition";
import type { RatioInputs } from "./ratios";
import { industry, RECENT } from "./__fixtures__/condition";

describe("deciles", () => {
  it("ranks with ties counting half, and turns a share into its tenth", () => {
    const xs = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    expect(shareBelow(xs, 10)).toBeCloseTo(0.95, 12);
    expect(shareBelow(xs, 1)).toBeCloseTo(0.05, 12);
    expect(shareBelow([1, 2, 2, 3], 2)).toBeCloseTo(0.5, 12);
    expect(decileOf(0.95)).toBe(10);
    expect(decileOf(0.05)).toBe(1);
    expect(decileOf(0.5)).toBe(6); // the 6th tenth starts at 50 %
    expect(decileOf(0.4999)).toBe(5);
    expect(decileOf(1)).toBe(10);
    expect(decileOf(0)).toBe(1);
  });

  it("tells a split from dilution", () => {
    expect(looksLikeSplit(10)).toBe(true);
    expect(looksLikeSplit(0.25)).toBe(true); // a 1-for-4 reverse split
    expect(looksLikeSplit(2.04)).toBe(true);
    expect(looksLikeSplit(1.05)).toBe(false);
    expect(looksLikeSplit(2.4)).toBe(false);
  });
});

const general: RatioInputs = {
  revenue: 1000,
  revenuePrev: 900,
  grossProfit: 400,
  operatingIncome: 200,
  netIncome: 150,
  eps: 1.5,
  epsPrev: 1.2,
  ocf: 210,
  capex: 60,
  equity: 800,
  assets: 2000,
  assetsPrev: 1800,
  longTermDebt: 400,
  currentDebt: 50,
  cash: 150,
  depreciation: 40,
  currentAssets: 600,
  currentLiabilities: 300,
  retainedEarnings: 500,
  totalLiabilities: 1200,
  dilutedShares: 102,
  stockComp: 20,
  dividendsPaid: 50,
  buybacks: 25,
  interestExpense: 16,
};
const prior: RatioInputs = { revenue: 900, revenuePrev: 810, dilutedShares: 100, ocf: 180, capex: 50, equity: 760, netIncome: 130, assets: 1800, assetsPrev: 1700 };

describe("the measures, worked out by hand", () => {
  it("a general business", () => {
    const m = conditionMeasures({ cik: 1, sic: 2080, cur: general, prior });
    expect(m.operatingMargin).toBeCloseTo(0.2, 12);
    expect(m.roic).toBeCloseTo((200 * 0.79) / (800 + 400), 12);
    expect(m.revenueGrowth).toBeCloseTo(1000 / 900 - 1, 12);
    expect(m.revenueCagr2).toBeCloseTo(Math.sqrt(1000 / 810) - 1, 12);
    expect(m.fcfGrowth).toBeCloseTo(150 / 130 - 1, 12);
    expect(m.netDebtToEbitda).toBeCloseTo((400 + 50 - 150) / 240, 12);
    expect(m.interestCover).toBeCloseTo(200 / 16, 12);
    expect(m.currentRatio).toBeCloseTo(2, 12);
    expect(m.cashConversion).toBeCloseTo(210 / 150, 12);
    expect(m.accruals).toBeCloseTo((150 - 210) / 1900, 12);
    expect(m.dilution).toBeCloseTo(0.02, 12);
    expect(m.stockPay).toBeCloseTo(0.02, 12);
    expect(m.payoutCover).toBeCloseTo(150 / 75, 12);
    expect(m.roe).toBeCloseTo(150 / 800, 12); // computed, though not part of a general business's parts
    expect(partMeasures("general", "profitability")).not.toContain("roe");
    expect(m.bookGrowth).toBeNull();
    expect(m.earningsTrend).toBeNull();
  });

  it("leaves out what can't be measured instead of guessing", () => {
    const m = conditionMeasures({ cik: 1, sic: 2080, cur: { ...general, netIncome: -10, interestExpense: undefined, dividendsPaid: undefined, buybacks: undefined, stockComp: undefined }, prior: { ...prior, dilutedShares: 10.2 } });
    expect(m.cashConversion).toBeNull(); // a loss: conversion means nothing
    expect(m.interestCover).toBeNull();
    expect(m.payoutCover).toBeNull(); // nothing paid out: neither good nor bad
    expect(m.stockPay).toBeNull(); // not reported isn't zero
    expect(m.dilution).toBeNull(); // a 10-for-1 split, not dilution
  });

  it("a bank: book value growth and payouts against earnings; no cash-flow measures", () => {
    const bank = { ...general, revenue: undefined, grossProfit: undefined };
    const m = conditionMeasures({ cik: 2, sic: 6021, cur: bank, prior });
    expect(m.bookGrowth).toBeCloseTo(800 / 102 / (760 / 100) - 1, 12);
    expect(m.payoutCover).toBeCloseTo(150 / 75, 12);
    expect(m.cashConversion).toBeNull();
    expect(m.roic).toBeNull();
    expect(partMeasures("bank", "quality")).toEqual([]);
  });
});

describe("direction: the last four quarters against the same four a year before", () => {
  const q = (revenue: number, operatingIncome: number, netIncome = operatingIncome): QuarterFigures => ({ revenue, operatingIncome, netIncome });
  const recent = ["CY2025Q4", "CY2026Q1", "CY2026Q2", "CY2026Q3"];

  it("uses the quarters reported in both years (a missing fourth quarter is skipped)", () => {
    const quarters = new Map([
      ["CY2025Q1", q(100, 10)], ["CY2025Q2", q(100, 10)], ["CY2025Q3", q(100, 10)],
      ["CY2026Q1", q(110, 12)], ["CY2026Q2", q(120, 15)], ["CY2026Q3", q(130, 18)],
    ]);
    const d = directionMeasures(quarters, recent);
    expect(d.matched).toBe(3);
    expect(d.revenueTrend).toBeCloseTo(360 / 300 - 1, 12);
    expect(d.marginTrend).toBeCloseTo(45 / 360 - 30 / 300, 12);
    expect(d.earningsTrend).toBeCloseTo((45 - 30) / 30, 12);
  });

  it("needs three matched quarters", () => {
    const quarters = new Map([["CY2025Q2", q(100, 10)], ["CY2025Q3", q(100, 10)], ["CY2026Q2", q(120, 15)], ["CY2026Q3", q(130, 18)]]);
    expect(directionMeasures(quarters, recent).revenueTrend).toBeNull();
  });
});


describe("scoring an industry", () => {
  it("puts the strongest in the top tenth and the weakest in the bottom, every part and the headline", () => {
    const u = scoreUniverse(industry(), RECENT);
    const best = u.results[11];
    const worst = u.results[0];
    expect(best.group).toEqual({ level: 4, code: 2080, size: 12 });
    for (const part of ["profitability", "growth", "strength", "quality", "shareholders", "direction"] as const) {
      expect([part, best.parts[part].score]).toEqual([part, 10]);
      expect([part, worst.parts[part].score]).toEqual([part, 1]);
    }
    expect(best.score).toBe(10);
    expect(best.rank).toBe(1);
    expect(best.betterThan).toBe(1);
    expect(worst.score).toBe(1);
    expect(worst.rank).toBe(12);
    expect(worst.betterThan).toBe(0);
    expect(u.results[5].score).toBe(5); // 6th of 12: share (5 + 0.5) / 12 = 45.8 % → the 5th tenth
    expect(best.scored).toBe(12);
  });

  it("gives the group median of a measure for the evidence", () => {
    const u = scoreUniverse(industry(), RECENT);
    const { median, n } = groupMedian(u, "operatingMargin", u.results[0].group);
    expect(n).toBe(12);
    // Operating margins of k = 6 and 7, averaged.
    expect(median).toBeCloseTo(((50 + 90) / 1120 + (50 + 105) / 1140) / 2, 12);
  });

  it("scores nobody in an industry too small to compare", () => {
    const u = scoreUniverse(industry(6), RECENT);
    expect(u.results.every((r) => r.score === null && r.group === null)).toBe(true);
  });

  it("needs four parts for a headline", () => {
    const rows = industry().map((r) => ({ ...r, quarters: null, cur: { ...r.cur, stockComp: undefined, dividendsPaid: undefined, dilutedShares: undefined }, prior: null }));
    const u = scoreUniverse(rows, RECENT);
    // Without quarters, share counts, the year before or payouts: direction and shareholders are gone, growth thins out.
    expect(u.results[11].parts.direction.score).toBeNull();
    expect(u.results[11].parts.shareholders.score).toBeNull();
    expect(u.results[11].score).not.toBeNull(); // profitability, growth (revenue, EPS), strength, quality remain
  });
});

describe("history", () => {
  const snap = (score: number, parts: Snapshot["parts"], accn = "A1"): Snapshot => ({ at: "2026-11-01", score, parts, filing: { accn, end: "2026-09-30" }, basis: { year: 2025, quarter: "CY2026Q3" } });

  it("says which part and measure moved the score, and whether its own filing did it", () => {
    const before = snap(7, { quality: { score: 7, measures: { cashConversion: 7, accruals: 6 } }, growth: { score: 6, measures: { revenueGrowth: 6 } } }, "A1");
    const after = snap(6, { quality: { score: 4, measures: { cashConversion: 4, accruals: 6 } }, growth: { score: 6, measures: { revenueGrowth: 6 } } }, "A2");
    expect(explainChange(before, after)).toEqual({
      from: 7,
      to: 6,
      cause: "own_filing",
      filing: { accn: "A2", end: "2026-09-30" },
      driver: { part: "quality", from: 7, to: 4, measure: "cashConversion", mFrom: 7, mTo: 4 },
    });
    expect(explainChange(before, snap(7, after.parts, "A2"))).toBeNull();
    expect(explainChange(before, { ...after, filing: before.filing })?.cause).toBe("peers");
  });

  it("stores a snapshot only when something changed", () => {
    const a = snap(7, { quality: { score: 7, measures: {} } });
    expect(changed(null, a)).toBe(true);
    expect(changed(a, { ...a })).toBe(false);
    expect(changed(a, { ...a, filing: { accn: "A9", end: "2026-12-31" } })).toBe(true);
    expect(changed(a, { ...a, parts: { quality: { score: 6, measures: {} } } })).toBe(true);
    // The database hands parts back in its own key order: the same figures aren't a change.
    const b = snap(7, { quality: { score: 7, measures: { accruals: 6, cashConversion: 7 } }, growth: { score: 6, measures: { revenueGrowth: 6 } } });
    const reordered = snap(7, { growth: { score: 6, measures: { revenueGrowth: 6 } }, quality: { score: 7, measures: { cashConversion: 7, accruals: 6 } } });
    expect(changed(b, reordered)).toBe(false);
    expect(changed(b, snap(7, { ...b.parts, quality: { score: 7, measures: { accruals: 5, cashConversion: 7 } } }))).toBe(true);
    expect(changed(b, snap(7, { quality: b.parts.quality }))).toBe(true);
  });

  it("keeps each part's decile and its measures' deciles, only for parts that apply", () => {
    const u = scoreUniverse(industry(12, 6021), RECENT);
    const s = snapshotParts(u.results[11]);
    expect(Object.keys(s).sort()).toEqual(["direction", "growth", "profitability", "shareholders", "strength"]);
  });

  it("finds the newest filing behind a company's figures", () => {
    expect(newestFiling([{ a: "0001-25-1", e: "2025-12-31" }, undefined, { a: "0001-26-9", e: "2026-09-30" }, { a: "0001-26-2", e: "2026-06-30" }])).toEqual({ accn: "0001-26-9", end: "2026-09-30" });
    expect(newestFiling([])).toBeNull();
  });
});

describe("price, apart from the score", () => {
  it("1 is the cheapest tenth of its own history, 10 the dearest; yields run the other way", () => {
    expect(priceScore(3, false)).toBe(1);
    expect(priceScore(97, false)).toBe(10);
    expect(priceScore(25, false)).toBe(3);
    expect(priceScore(97, true)).toBe(1); // a high free-cash-flow yield is a low price
  });
});

describe("track record", () => {
  it("medians and shares per score, only for buckets with enough companies", () => {
    const scored = Array.from({ length: MIN_BUCKET }, (_, i) => ({
      score: 10,
      type: "general" as const,
      cur: { revenue: 100, operatingIncome: 10, netIncome: 5 },
      next: { revenue: 100 + i, operatingIncome: 12, netIncome: i < 5 ? -1 : 5 },
    }));
    const few = [{ score: 1, type: "general" as const, cur: { revenue: 100, netIncome: 1 }, next: { revenue: 90, netIncome: -1 } }];
    const t = trackRecord([{ scored: [...scored, ...few] }]);
    const ten = t.find((b) => b.score === 10)!;
    expect(ten.companies).toBe(MIN_BUCKET);
    expect(ten.revenueGrowth).toBeCloseTo(0.095, 12); // median of 0 … 19 %, 20 values
    expect(ten.loss).toBeCloseTo(5 / MIN_BUCKET, 12);
    expect(ten.marginChange).toBeCloseTo((12 / 109 - 0.1 + (12 / 110 - 0.1)) / 2, 12);
    const one = t.find((b) => b.score === 1)!;
    expect(one.companies).toBe(1);
    expect(one.revenueGrowth).toBeNull();
  });
});
