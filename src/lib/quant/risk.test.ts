import { describe, expect, it } from "vitest";
import ref from "../__fixtures__/quant-reference.json";
import { must } from "./result";
import { simpleReturns } from "./returns";
import {
  annualizedVolatility,
  beta,
  correlationMatrix,
  covarianceMatrix,
  downsideDeviation,
  drawdownSeries,
  historicalCVaR,
  historicalVaR,
  maxDrawdown,
  parametricCVaR,
  parametricVaR,
  sharpe,
  sortino,
} from "./risk";

const { asset, benchmark, periodsPerYear, riskFree } = ref.series;
const ra = must(simpleReturns(asset));
const rb = must(simpleReturns(benchmark));
const S = ref.stats;

describe("risk-adjusted return (reference: scripts/reference/quant_reference.py)", () => {
  it("volatility, Sharpe and Sortino", () => {
    expect(must(annualizedVolatility(ra, periodsPerYear))).toBeCloseTo(S.annualizedVolatility, 13);
    expect(must(sharpe(ra, { periodsPerYear, riskFree }))).toBeCloseTo(S.sharpe, 11);
    expect(must(downsideDeviation(ra, riskFree / periodsPerYear))).toBeCloseTo(S.downsideDeviation, 14);
    expect(must(sortino(ra, { periodsPerYear, riskFree }))).toBeCloseTo(S.sortino, 11);
  });

  it("hand-checked Sharpe: returns of 1 % and 3 % a period, no risk-free rate, 4 periods a year", () => {
    // mean 2 %, sample sd √((1² + 1²) ÷ 1) % = 1.4142 %; × √4 → 2 ÷ 1.4142 × 2 = 2.8284
    expect(must(sharpe([0.01, 0.03], { periodsPerYear: 4 }))).toBeCloseTo(2 * Math.SQRT2, 12);
  });

  it("beta against the benchmark", () => {
    expect(must(beta(ra, rb))).toBeCloseTo(S.beta, 12);
    expect(must(beta([0.02, -0.04, 0.06], [0.01, -0.02, 0.03]))).toBeCloseTo(2, 12); // twice the move
  });

  it("refuses ratios that have no meaning", () => {
    expect(sharpe([0.01, 0.01, 0.01], { periodsPerYear: 252 })).toEqual({ ok: false, reason: "zero_variance" });
    expect(sortino([0.01, 0.02], { periodsPerYear: 252 })).toEqual({ ok: false, reason: "no_downside" });
    expect(beta([0.01, 0.02], [0.01, 0.01])).toEqual({ ok: false, reason: "zero_variance" });
    expect(beta([0.01], [0.01, 0.02])).toEqual({ ok: false, reason: "length_mismatch" });
    expect(annualizedVolatility([], 252)).toEqual({ ok: false, reason: "empty" });
  });
});

describe("drawdown", () => {
  it("hand-checked: 100, 120, 90, 110, 130 falls 25 % from 120 and recovers at 130", () => {
    expect(must(maxDrawdown([100, 120, 90, 110, 130]))).toEqual({ depth: 0.25, peak: 1, trough: 2, recovery: 4, length: 3 });
    expect(must(drawdownSeries([100, 120, 90, 110, 130]))).toEqual([0, 0, -0.25, 110 / 120 - 1, 0]);
  });

  it("an unrecovered fall lasts until the last value", () => {
    expect(must(maxDrawdown([100, 80, 90]))).toEqual({ depth: expect.closeTo(0.2, 14), peak: 0, trough: 1, recovery: null, length: 2 });
  });

  it("a series that only rises has no drawdown", () => {
    expect(must(maxDrawdown([1, 2, 3])).depth).toBe(0);
  });

  it("agrees with the Python reference", () => {
    const d = must(maxDrawdown(asset));
    expect(d.depth).toBeCloseTo(S.maxDrawdown.depth, 14);
    expect([d.peak, d.trough, d.recovery, d.length]).toEqual([S.maxDrawdown.peak, S.maxDrawdown.trough, S.maxDrawdown.recovery, S.maxDrawdown.length]);
  });

  it("rejects prices at or below zero", () => {
    expect(maxDrawdown([100, 0, 50])).toEqual({ ok: false, reason: "invalid_input" });
    expect(maxDrawdown([100])).toEqual({ ok: false, reason: "too_short" });
  });
});

describe("value at risk", () => {
  for (const [conf, block] of [
    [0.95, S.var95],
    [0.99, S.var99],
  ] as const) {
    it(`historical and parametric at ${conf * 100} %`, () => {
      expect(must(historicalVaR(ra, conf))).toBeCloseTo(block.historicalVaR, 14);
      expect(must(historicalCVaR(ra, conf))).toBeCloseTo(block.historicalCVaR, 14);
      expect(must(parametricVaR(ra, conf))).toBeCloseTo(block.parametricVaR_h1, 12);
      expect(must(parametricCVaR(ra, conf))).toBeCloseTo(block.parametricCVaR_h1, 12);
      expect(must(parametricVaR(ra, conf, 10))).toBeCloseTo(block.parametricVaR_h10, 12);
      expect(must(parametricCVaR(ra, conf, 10))).toBeCloseTo(block.parametricCVaR_h10, 12);
    });
  }

  it("hand-checked: 20 returns from −10 % to +9 %, 95 % historical VaR", () => {
    const rs = Array.from({ length: 20 }, (_, i) => (i - 10) / 100);
    // 5th percentile (type 7): h = 19 × 0.05 = 0.95 → −10 % + 0.95 × 1 % = −9.05 %
    expect(must(historicalVaR(rs, 0.95))).toBeCloseTo(0.0905, 14);
    expect(must(historicalCVaR(rs, 0.95))).toBeCloseTo(0.1, 14); // only −10 % is beyond it
  });

  it("CVaR is never smaller than VaR", () => {
    expect(must(historicalCVaR(ra))).toBeGreaterThanOrEqual(must(historicalVaR(ra)));
    expect(must(parametricCVaR(ra))).toBeGreaterThanOrEqual(must(parametricVaR(ra)));
  });

  it("needs enough history to reach the tail", () => {
    expect(historicalVaR(ra.slice(0, 19), 0.95)).toEqual({ ok: false, reason: "too_short" });
    expect(historicalVaR(ra.slice(0, 20), 0.95).ok).toBe(true);
    expect(historicalVaR(ra, 1)).toEqual({ ok: false, reason: "invalid_input" });
    expect(parametricVaR([0.01, 0.01], 0.95)).toEqual({ ok: false, reason: "zero_variance" });
  });
});

describe("matrices", () => {
  it("covariance and correlation of several series", () => {
    const cov = must(covarianceMatrix([ra, rb]));
    expect(cov[0][1]).toBeCloseTo(S.covariance, 15);
    expect(cov[1][0]).toBe(cov[0][1]);
    const corr = must(correlationMatrix([ra, rb]));
    expect(corr[0][0]).toBeCloseTo(1, 15);
    expect(corr[0][1]!).toBeCloseTo(S.correlation, 12);
  });

  it("a series that doesn't move has no correlation, and the rest still stands", () => {
    const corr = must(correlationMatrix([ra.slice(0, 5), [0, 0, 0, 0, 0], rb.slice(0, 5)]));
    expect(corr[1]).toEqual([null, null, null]);
    expect(corr[0][1]).toBeNull();
    expect(corr[0][2]).not.toBeNull();
  });

  it("needs series of the same length", () => {
    expect(covarianceMatrix([ra, rb.slice(1)])).toEqual({ ok: false, reason: "length_mismatch" });
    expect(covarianceMatrix([])).toEqual({ ok: false, reason: "empty" });
  });
});
