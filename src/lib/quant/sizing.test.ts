import { describe, expect, it } from "vitest";
import { must } from "./result";
import { atrStop, fixedFractional, kellyFraction } from "./sizing";

describe("Kelly fraction", () => {
  it("p = 0.6 at even odds stakes 20 % (Kelly, 1956; Thorp's coin example)", () => {
    expect(must(kellyFraction(0.6, 1))).toBeCloseTo(0.2, 15);
  });

  it("hand-checked: a fair coin paying 2 to 1 stakes 25 %; unfavourable odds come out negative", () => {
    expect(must(kellyFraction(0.5, 2))).toBeCloseTo(0.25, 15);
    expect(must(kellyFraction(0.4, 1))).toBeCloseTo(-0.2, 15);
  });

  it("refuses probabilities outside (0, 1) and non-positive payoffs", () => {
    for (const [p, b] of [[0, 1], [1, 1], [0.5, 0], [0.5, -1], [NaN, 1]]) expect(kellyFraction(p, b)).toEqual({ ok: false, reason: "invalid_input" });
  });
});

describe("fixed-fractional sizing", () => {
  it("hand-checked: 1 % of 10,000 with a stop 2 below a 50 entry is 50 shares", () => {
    expect(must(fixedFractional({ account: 10_000, riskFraction: 0.01, entry: 50, stop: 48, direction: "long" }))).toEqual({
      shares: 50,
      perShare: 2,
      budget: 100,
      positionValue: 2500,
      moneyAtRisk: 100,
      fractionOfAccount: 0.25,
      capped: false,
    });
  });

  it("a short's stop is above the entry; rounding is down to the step", () => {
    const s = must(fixedFractional({ account: 10_000, riskFraction: 0.01, entry: 50, stop: 53, direction: "short" }));
    expect(s.shares).toBe(33); // 100 ÷ 3 = 33.3
    const f = must(fixedFractional({ account: 10_000, riskFraction: 0.01, entry: 50, stop: 53, direction: "short", step: 0.001 }));
    expect(f.shares).toBe(33.333);
  });

  it("never more than the account can pay for", () => {
    const s = must(fixedFractional({ account: 1000, riskFraction: 0.02, entry: 100, stop: 99.5, direction: "long" }));
    expect(s).toMatchObject({ shares: 10, capped: true, positionValue: 1000 }); // the risk budget alone would be 40 shares
  });

  it("refuses a stop on the winning side or at the entry", () => {
    expect(fixedFractional({ account: 1000, riskFraction: 0.01, entry: 50, stop: 55, direction: "long" })).toEqual({ ok: false, reason: "invalid_input" });
    expect(fixedFractional({ account: 1000, riskFraction: 0.01, entry: 50, stop: 50, direction: "short" })).toEqual({ ok: false, reason: "invalid_input" });
    expect(fixedFractional({ account: 0, riskFraction: 0.01, entry: 50, stop: 45, direction: "long" })).toEqual({ ok: false, reason: "invalid_input" });
  });
});

describe("ATR stop", () => {
  it("two ATRs from the entry, on the losing side", () => {
    expect(must(atrStop(100, 2.5, 2, "long"))).toBe(95);
    expect(must(atrStop(100, 2.5, 2, "short"))).toBe(105);
    expect(atrStop(4, 2.5, 2, "long")).toEqual({ ok: false, reason: "invalid_input" }); // below zero
  });
});
