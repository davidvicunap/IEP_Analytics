import { describe, expect, it } from "vitest";
import ref from "../__fixtures__/quant-reference.json";
import { blackScholes, intrinsic, type OptionInputs } from "./options";
import { must } from "./result";

const value = (o: OptionInputs) => must(blackScholes(o));

describe("Black–Scholes–Merton", () => {
  it("Hull's worked example: S = 42, K = 40, r = 10 %, σ = 20 %, T = 0.5 → call 4.76, put 0.81", () => {
    // Hull, Options, Futures, and Other Derivatives, chapter "The Black–Scholes–Merton model":
    // d1 = 0.7693, d2 = 0.6278, c = 4.76, p = 0.81.
    const base = { spot: 42, strike: 40, years: 0.5, rate: 0.1, vol: 0.2 };
    const c = value({ type: "call", ...base });
    const p = value({ type: "put", ...base });
    expect(c.d1).toBeCloseTo(0.7693, 4);
    expect(c.d2).toBeCloseTo(0.6278, 4);
    expect(c.price).toBeCloseTo(4.76, 2);
    expect(p.price).toBeCloseTo(0.81, 2);
  });

  it("Hull's Greek letters example: S = 49, K = 50, r = 5 %, σ = 20 %, T = 20 weeks", () => {
    // Hull, chapter "The Greek letters": c ≈ 2.40, Δ = 0.522, Γ = 0.066, Θ = −4.31 a year,
    // vega = 12.1 (per 1.00 of σ), ρ = 8.91 (per 1.00 of r).
    const g = value({ type: "call", spot: 49, strike: 50, years: 20 / 52, rate: 0.05, vol: 0.2 });
    expect(g.price).toBeCloseTo(2.4, 2);
    expect(g.delta).toBeCloseTo(0.522, 3);
    expect(g.gamma).toBeCloseTo(0.066, 3);
    expect(g.theta).toBeCloseTo(-4.31, 2);
    expect(g.thetaPerDay).toBeCloseTo(-4.31 / 365, 4);
    expect(g.vega).toBeCloseTo(12.1, 1);
    expect(g.rho).toBeCloseTo(8.91, 2);
  });

  it("agrees with the Python reference, with and without a dividend yield", () => {
    for (const c of ref.options) {
      const v = value(c.in as OptionInputs);
      expect(v.price).toBeCloseTo(c.out.price, 11);
      expect(v.d1).toBeCloseTo(c.out.d1, 12);
    }
  });

  it("put–call parity: c − p = S e^(−qT) − K e^(−rT)", () => {
    for (const o of [
      { spot: 42, strike: 40, years: 0.5, rate: 0.1, vol: 0.2, dividendYield: 0 },
      { spot: 100, strike: 130, years: 2, rate: 0.03, vol: 0.45, dividendYield: 0.015 },
    ]) {
      const c = value({ type: "call", ...o }).price;
      const p = value({ type: "put", ...o }).price;
      expect(c - p).toBeCloseTo(o.spot * Math.exp(-o.dividendYield * o.years) - o.strike * Math.exp(-o.rate * o.years), 12);
    }
  });

  it("each Greek matches a finite difference of the price", () => {
    const base: OptionInputs = { type: "put", spot: 100, strike: 105, years: 0.75, rate: 0.04, vol: 0.3, dividendYield: 0.01 };
    const g = value(base);
    const at = (patch: Partial<OptionInputs>) => value({ ...base, ...patch }).price;
    const h = 1e-4; // central differences: error ~h², small next to these tolerances
    expect(g.delta).toBeCloseTo((at({ spot: 100 + h }) - at({ spot: 100 - h })) / (2 * h), 7);
    expect(g.vega).toBeCloseTo((at({ vol: 0.3 + h }) - at({ vol: 0.3 - h })) / (2 * h), 6);
    expect(g.rho).toBeCloseTo((at({ rate: 0.04 + h }) - at({ rate: 0.04 - h })) / (2 * h), 6);
    expect(g.theta).toBeCloseTo(-(at({ years: 0.75 + h }) - at({ years: 0.75 - h })) / (2 * h), 6); // value lost as T shrinks
    const k = 1e-2; // a second difference needs a wider step to stay clear of rounding
    expect(g.gamma).toBeCloseTo((at({ spot: 100 + k }) - 2 * g.price + at({ spot: 100 - k })) / (k * k), 6);
  });

  it("refuses inputs with no price, and gives the intrinsic value at expiry", () => {
    const base = { type: "call" as const, spot: 100, strike: 100, years: 1, rate: 0.05, vol: 0.2 };
    for (const bad of [{ years: 0 }, { vol: 0 }, { spot: -1 }, { strike: 0 }, { rate: NaN }]) expect(blackScholes({ ...base, ...bad })).toEqual({ ok: false, reason: "invalid_input" });
    expect(intrinsic("call", 110, 100)).toBe(10);
    expect(intrinsic("put", 110, 100)).toBe(0);
    expect(intrinsic("put", 90, 100)).toBe(10);
  });
});
