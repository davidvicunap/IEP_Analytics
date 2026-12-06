import { describe, expect, it } from "vitest";
import ref from "../__fixtures__/quant-reference.json";
import { must } from "./result";
import { annualizedReturn, cagr, cagrOfSeries, growthOf, logReturns, momentum, PERIODS_PER_YEAR, simpleReturns, totalReturn, yearsBetween } from "./returns";

describe("returns", () => {
  it("hand-checked: 100 → 110 → 99 is +10 % then −10 %, −1 % overall", () => {
    const r = must(simpleReturns([100, 110, 99]));
    expect(r[0]).toBeCloseTo(0.1, 15);
    expect(r[1]).toBeCloseTo(-0.1, 15);
    expect(must(totalReturn(r))).toBeCloseTo(-0.01, 15);
    const l = must(logReturns([100, 110, 99]));
    expect(l[0] + l[1]).toBeCloseTo(Math.log(0.99), 15); // log returns add up
    expect(growthOf(r, 100).at(-1)).toBeCloseTo(99, 12);
  });

  it("CAGR: doubling in 5 years is 2^(1/5) − 1 = 14.87 % a year", () => {
    expect(must(cagr(100, 200, 5))).toBeCloseTo(0.148698355, 9);
    expect(must(cagr(100, 0, 3))).toBe(-1); // a total loss
    expect(must(cagr(100, 100, 2))).toBe(0);
  });

  it("agrees with the Python reference on a fixed series", () => {
    const { asset, periodsPerYear } = ref.series;
    const r = must(simpleReturns(asset));
    expect(must(totalReturn(r))).toBeCloseTo(ref.stats.totalReturn, 12);
    expect(must(cagrOfSeries(asset, periodsPerYear))).toBeCloseTo(ref.stats.cagr, 12);
    expect(must(annualizedReturn(r, periodsPerYear))).toBeCloseTo(ref.stats.annualizedReturn, 12);
    expect(must(logReturns(asset)).reduce((a, b) => a + b, 0)).toBeCloseTo(ref.stats.logReturnSum, 12);
  });

  it("uses 252 trading days for stocks and 365 for crypto", () => {
    expect(PERIODS_PER_YEAR.stock).toBe(252);
    expect(PERIODS_PER_YEAR.crypto).toBe(365);
    expect(yearsBetween("2024-01-01", "2025-01-01")).toBeCloseTo(366 / 365.25, 12);
  });

  it("says why instead of returning NaN or 0", () => {
    expect(simpleReturns([])).toEqual({ ok: false, reason: "empty" });
    expect(simpleReturns([100])).toEqual({ ok: false, reason: "too_short" });
    expect(simpleReturns([100, 0, 50])).toEqual({ ok: false, reason: "invalid_input" });
    expect(cagr(0, 100, 1)).toEqual({ ok: false, reason: "invalid_input" });
    expect(cagr(100, 120, 0)).toEqual({ ok: false, reason: "invalid_input" });
    expect(totalReturn([-1.5])).toEqual({ ok: false, reason: "invalid_input" });
  });
});

describe("momentum, 12 minus 1", () => {
  it("is the return from a year ago to a month ago, the last month left out", () => {
    // 253 closes: 100 a year ago (index 0), 130 a month ago (index 231), then a fall to 90 today.
    const xs = Array.from({ length: 253 }, (_, i) => (i === 0 ? 100 : i === 231 ? 130 : i > 231 ? 90 : 110));
    expect(must(momentum(xs))).toBeCloseTo(0.3, 12);
    // Longer series read only their last year.
    expect(must(momentum([50, 60, ...xs]))).toBeCloseTo(0.3, 12);
    expect(must(momentum([10, 20, 30, 40], 3, 1))).toBeCloseTo(30 / 10 - 1, 12);
  });

  it("refuses a series shorter than a year and impossible prices", () => {
    expect(momentum(Array.from({ length: 252 }, () => 10))).toEqual({ ok: false, reason: "too_short" });
    expect(momentum([10, 0, 12], 2, 1)).toEqual({ ok: false, reason: "invalid_input" });
    expect(momentum([10, 11, 12], 1, 1)).toEqual({ ok: false, reason: "invalid_input" });
  });
});
