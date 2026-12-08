import { describe, expect, it } from "vitest";
import ref from "../__fixtures__/quant-reference.json";
import { horizonReturns, portfolioReturns, riskShares } from "./portfolio";
import { must } from "./result";
import { simpleReturns } from "./returns";
import { annualizedVolatility, beta, covarianceMatrix, historicalCVaR, historicalVaR, maxDrawdown } from "./risk";
import { growthOf } from "./returns";
import { variance } from "./stats";

const P = ref.portfolio;
const R = [ref.series.asset, ref.series.benchmark, P.third].map((p) => must(simpleReturns(p)));

describe("a portfolio at fixed weights (reference: scripts/reference/quant_reference.py)", () => {
  const rp = must(portfolioReturns(P.weights, R));

  it("returns each period, volatility and beta", () => {
    rp.forEach((r, i) => expect(r).toBeCloseTo(P.returns[i], 15));
    expect(must(annualizedVolatility(rp, 252))).toBeCloseTo(P.volatility, 13);
    expect(must(beta(rp, R[1]))).toBeCloseTo(P.betaToBenchmark, 12);
  });

  it("each holding's share of the risk adds up to the portfolio's variance", () => {
    const cov = must(covarianceMatrix(R));
    const shares = must(riskShares(P.weights, cov));
    shares.forEach((s, i) => expect(s).toBeCloseTo(P.riskShares[i], 12));
    expect(shares.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 14);
    // wᵀΣw is the variance of the portfolio's own returns.
    expect(must(variance(rp))).toBeCloseTo(P.varianceFromMatrix, 16);
  });

  it("10-day returns, overlapping, and their VaR", () => {
    const h10 = must(horizonReturns(rp, 10));
    expect(h10.length).toBe(P.h10.count);
    expect(h10[0]).toBeCloseTo(P.h10.first, 14);
    expect(h10.at(-1)!).toBeCloseTo(P.h10.last, 14);
    expect(must(historicalVaR(h10, 0.95))).toBeCloseTo(P.h10.historicalVaR95, 14);
    expect(must(historicalCVaR(h10, 0.95))).toBeCloseTo(P.h10.historicalCVaR95, 14);
  });

  it("drawdown of the growth of 1", () => {
    const d = must(maxDrawdown(growthOf(rp)));
    expect(d.depth).toBeCloseTo(P.maxDrawdown.depth, 13);
    expect([d.peak, d.trough, d.recovery, d.length]).toEqual([P.maxDrawdown.peak, P.maxDrawdown.trough, P.maxDrawdown.recovery, P.maxDrawdown.length]);
  });

  it("hand-checked: two holdings, half each", () => {
    expect(must(portfolioReturns([0.5, 0.5], [[0.02, -0.01], [0.0, 0.03]]))).toEqual([expect.closeTo(0.01, 15), expect.closeTo(0.01, 15)]);
    // Variances 1 and 4, covariance 0: shares 0.25·1 ÷ 1.25 and 0.25·4 ÷ 1.25.
    expect(must(riskShares([0.5, 0.5], [[1, 0], [0, 4]]))).toEqual([0.2, 0.8]);
    // A hedge lowers the risk: its share is negative.
    expect(must(riskShares([0.8, 0.2], [[1, -0.9], [-0.9, 1]]))[1]).toBeLessThan(0);
    expect(must(horizonReturns([0.1, 0.1, -0.5], 2))).toEqual([expect.closeTo(0.21, 14), expect.closeTo(-0.45, 14)]);
  });

  it("says why it can't answer", () => {
    expect(portfolioReturns([], [])).toEqual({ ok: false, reason: "empty" });
    expect(portfolioReturns([1], [[0.1], [0.2]])).toEqual({ ok: false, reason: "length_mismatch" });
    expect(portfolioReturns([0.5, 0.5], [[0.1], [0.2, 0.1]])).toEqual({ ok: false, reason: "length_mismatch" });
    expect(portfolioReturns([1], [[-1.5]])).toEqual({ ok: false, reason: "invalid_input" });
    expect(riskShares([1, 0], [[0, 0], [0, 0]])).toEqual({ ok: false, reason: "zero_variance" });
    expect(horizonReturns([0.1], 2)).toEqual({ ok: false, reason: "too_short" });
    expect(horizonReturns([0.1], 0)).toEqual({ ok: false, reason: "invalid_input" });
  });
});
