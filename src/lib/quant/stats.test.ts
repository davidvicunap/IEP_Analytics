import { describe, expect, it } from "vitest";
import ref from "../__fixtures__/quant-reference.json";
import { correlation, covariance, mean, median, quantile, stdev, variance } from "./stats";
import { must } from "./result";
import { simpleReturns } from "./returns";

const ra = must(simpleReturns(ref.series.asset));
const rb = must(simpleReturns(ref.series.benchmark));

describe("descriptive statistics", () => {
  it("hand-checked: the textbook series 2, 4, 4, 4, 5, 5, 7, 9", () => {
    const xs = [2, 4, 4, 4, 5, 5, 7, 9];
    expect(must(mean(xs))).toBe(5);
    expect(must(stdev(xs, "population"))).toBe(2); // Σ(x − 5)² = 32; 32 ÷ 8 = 4
    expect(must(variance(xs))).toBeCloseTo(32 / 7, 15);
  });

  it("quantiles interpolate like Excel's PERCENTILE.INC", () => {
    expect(must(quantile([1, 2, 3, 4], 0.25))).toBe(1.75);
    expect(must(quantile([4, 1, 3, 2], 0.9))).toBeCloseTo(3.7, 15);
    expect(must(median([5, 1, 3]))).toBe(3);
    expect(must(median([1, 2, 3, 4]))).toBe(2.5);
  });

  it("agrees with Python's statistics module on a fixed series", () => {
    expect(must(mean(ra))).toBeCloseTo(ref.stats.mean, 15);
    expect(must(stdev(ra))).toBeCloseTo(ref.stats.stdev, 15);
    expect(must(stdev(ra, "population"))).toBeCloseTo(ref.stats.pstdev, 15);
    expect(must(median(ra))).toBeCloseTo(ref.stats.median, 15);
    expect(must(covariance(ra, rb))).toBeCloseTo(ref.stats.covariance, 15);
    expect(must(correlation(ra, rb))).toBeCloseTo(ref.stats.correlation, 12);
  });

  it("perfectly related series correlate at ±1", () => {
    expect(must(correlation([1, 2, 3], [2, 4, 6]))).toBeCloseTo(1, 15);
    expect(must(correlation([1, 2, 3], [3, 2, 1]))).toBeCloseTo(-1, 15);
  });

  it("says why instead of returning NaN or 0", () => {
    expect(mean([])).toEqual({ ok: false, reason: "empty" });
    expect(stdev([1])).toEqual({ ok: false, reason: "too_short" });
    expect(mean([1, NaN])).toEqual({ ok: false, reason: "invalid_input" });
    expect(covariance([1, 2], [1, 2, 3])).toEqual({ ok: false, reason: "length_mismatch" });
    expect(correlation([1, 1, 1], [1, 2, 3])).toEqual({ ok: false, reason: "zero_variance" });
    expect(quantile([1, 2], 1.5)).toEqual({ ok: false, reason: "invalid_input" });
  });
});
