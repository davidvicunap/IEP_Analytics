import { describe, expect, it } from "vitest";
import { blackScholes } from "./options";
import { must } from "./result";
import { CONTRACT, continuousFromBondYield, curveAt, expiryProfile, legGreeks, netCost, pnlAt, positionGreeks, strikeStep, TEMPLATES, templateLegs, type Leg, type Market } from "./strategy";

const call = (side: Leg["side"], strike: number, price: number, quantity = 1): Leg => ({ kind: "call", side, strike, price, quantity });
const put = (side: Leg["side"], strike: number, price: number, quantity = 1): Leg => ({ kind: "put", side, strike, price, quantity });
const stock = (side: Leg["side"], price: number, quantity = CONTRACT): Leg => ({ kind: "stock", side, strike: 0, price, quantity });
const flat: Market = { rate: 0.05, dividendYield: 0, vol: 0.2 };
const atExpiry = (legs: Leg[], s: number) => must(pnlAt(legs, s, 0, flat));

// Hull, Options, Futures, and Other Derivatives, chapter "Trading strategies involving options".
// Hull gives each example per share; one contract here is 100 shares, so dollars are ×100.
describe("Hull's trading-strategy examples", () => {
  it("bull spread from calls: buy the 30 call for 3, sell the 35 call for 1", () => {
    // Cost 2; profit −2 below 30, S − 32 between the strikes, +3 above 35.
    const legs = [call("long", 30, 3), call("short", 35, 1)];
    expect(netCost(legs)).toBe(200);
    expect([25, 31, 33, 40].map((s) => atExpiry(legs, s))).toEqual([-200, -100, 100, 300]);
    expect(must(expiryProfile(legs))).toEqual({ breakevens: [32], maxGain: 300, maxLoss: -200, slopeAbove: 0 });
  });

  it("bear spread from puts: buy the 35 put for 3, sell the 30 put for 1", () => {
    const legs = [put("long", 35, 3), put("short", 30, 1)];
    expect(netCost(legs)).toBe(200);
    const p = must(expiryProfile(legs));
    expect(p.breakevens).toEqual([33]);
    expect([p.maxGain, p.maxLoss]).toEqual([300, -200]);
  });

  it("butterfly: calls at 55, 60 (two sold) and 65 for 10, 7 and 5", () => {
    // Cost $1; a profit between 56 and 64, at most $4, at 60.
    const legs = [call("long", 55, 10), call("short", 60, 7, 2), call("long", 65, 5)];
    expect(netCost(legs)).toBe(100);
    const p = must(expiryProfile(legs));
    expect(p.breakevens).toEqual([56, 64]);
    expect([p.maxGain, p.maxLoss]).toEqual([400, -100]);
    expect(atExpiry(legs, 60)).toBe(400);
  });

  it("straddle: a call for 4 and a put for 3 at 70, the stock at 69", () => {
    // At 69 the loss is 6; at 90 a profit of 13; at 55 a profit of 8. No limit to the gain.
    const legs = [call("long", 70, 4), put("long", 70, 3)];
    expect([69, 90, 55].map((s) => atExpiry(legs, s))).toEqual([-600, 1300, 800]);
    const p = must(expiryProfile(legs));
    expect(p.breakevens).toEqual([63, 77]);
    expect(p.maxGain).toBeNull();
    expect(p.maxLoss).toBe(-700);
  });
});

describe("best and worst cases worked by hand", () => {
  it("covered call: 100 shares at 50 and the 55 call sold for 2", () => {
    const legs = [stock("long", 50), call("short", 55, 2)];
    const p = must(expiryProfile(legs));
    expect(p.maxGain).toBe((55 - 50 + 2) * 100);
    expect(p.maxLoss).toBe((0 - 50 + 2) * 100); // the stock going to zero
    expect(p.breakevens).toEqual([48]);
    expect(netCost(legs)).toBe(4800);
  });

  it("a call sold alone has no limit to its loss; a put sold alone loses at most the strike less the premium", () => {
    expect(must(expiryProfile([call("short", 100, 4)]))).toMatchObject({ maxGain: 400, maxLoss: null, breakevens: [104], slopeAbove: -100 });
    expect(must(expiryProfile([put("short", 100, 4)]))).toMatchObject({ maxGain: 400, maxLoss: -9600, breakevens: [96] });
  });

  it("a breakeven exactly on a strike is listed once", () => {
    // Buy the 50 call for 5 and sell the 55 call for 0: zero at 55 and flat above.
    const p = must(expiryProfile([call("long", 50, 5), call("short", 55, 0)]));
    expect(p.breakevens).toEqual([55]);
    expect(p.maxGain).toBe(0);
  });

  it("refuses an empty position and impossible legs", () => {
    expect(expiryProfile([])).toEqual({ ok: false, reason: "empty" });
    expect(pnlAt([call("long", 0, 1)], 50, 0.1, flat)).toEqual({ ok: false, reason: "invalid_input" });
    expect(pnlAt([call("long", 50, -1)], 50, 0.1, flat)).toEqual({ ok: false, reason: "invalid_input" });
    expect(pnlAt([call("long", 50, 1, 0)], 50, 0.1, flat)).toEqual({ ok: false, reason: "invalid_input" });
    expect(pnlAt([call("long", 50, 1)], 50, 0.1, { ...flat, vol: 0 })).toEqual({ ok: false, reason: "invalid_input" });
  });
});

describe("before expiry", () => {
  const m: Market = { rate: 0.1, dividendYield: 0.03, vol: 0.2 };

  it("each option is valued by Black–Scholes; stock at the price", () => {
    // Hull's S = 42, K = 40, T = 0.5 example, with a dividend yield.
    const c = must(blackScholes({ type: "call", spot: 42, strike: 40, years: 0.5, rate: 0.1, vol: 0.2, dividendYield: 0.03 })).price;
    expect(must(pnlAt([call("long", 40, 0)], 42, 0.5, m))).toBeCloseTo(100 * c, 10);
    expect(must(pnlAt([stock("short", 40, 10)], 42, 0.5, m))).toBeCloseTo(-20, 12);
  });

  it("put–call parity: a long call and a short put at one strike are a forward, S e^(−qT) − K e^(−rT)", () => {
    const legs = [call("long", 40, 0), put("short", 40, 0)];
    const forward = 42 * Math.exp(-0.03 * 0.5) - 40 * Math.exp(-0.1 * 0.5);
    expect(must(pnlAt(legs, 42, 0.5, m))).toBeCloseTo(100 * forward, 9);
    const g = must(positionGreeks(legs, 42, 0.5, m)).total;
    expect(g.delta).toBeCloseTo(100 * Math.exp(-0.03 * 0.5), 9);
    expect(g.gamma).toBeCloseTo(0, 12);
    expect(g.vega).toBeCloseTo(0, 10);
  });

  it("each Greek of an iron condor matches a finite difference of its value", () => {
    const legs = [put("long", 90, 0.6), put("short", 95, 1.4), call("short", 105, 1.5), call("long", 110, 0.5)];
    const S = 101;
    const T = 30 / 365;
    const v = (s = S, t = T, mk: Market = m) => must(pnlAt(legs, s, t, mk));
    const g = must(positionGreeks(legs, S, T, m)).total;
    const h = 0.01;
    expect(g.delta).toBeCloseTo((v(S + h) - v(S - h)) / (2 * h), 4);
    expect(g.gamma).toBeCloseTo((v(S + h) - 2 * v(S) + v(S - h)) / (h * h), 3);
    const dt = 1e-5;
    expect(g.theta).toBeCloseTo(((v(S, T - dt) - v(S, T + dt)) / (2 * dt)) / 365, 5);
    const dv = 1e-5;
    expect(g.vega).toBeCloseTo((v(S, T, { ...m, vol: m.vol + dv }) - v(S, T, { ...m, vol: m.vol - dv })) / (2 * dv) / 100, 5);
    expect(g.rho).toBeCloseTo((v(S, T, { ...m, rate: m.rate + dv }) - v(S, T, { ...m, rate: m.rate - dv })) / (2 * dv) / 100, 5);
  });

  it("a short leg's Greeks are the long one's, negated; stock has delta only; a leg's own volatility wins", () => {
    const long = must(legGreeks(call("long", 40, 0), 42, 0.5, m));
    const short = must(legGreeks(call("short", 40, 0), 42, 0.5, m));
    expect(short.delta).toBeCloseTo(-long.delta, 12);
    expect(short.theta).toBeCloseTo(-long.theta, 12);
    expect(must(legGreeks(stock("short", 40, 50), 42, 0.5, m))).toEqual({ delta: -50, gamma: 0, theta: 0, vega: 0, rho: 0 });
    const own = must(legGreeks({ ...call("long", 40, 0), vol: 0.4 }, 42, 0.5, m));
    expect(own.vega).not.toBeCloseTo(long.vega, 3);
    expect(legGreeks(call("long", 40, 0), 42, 0, m)).toEqual({ ok: false, reason: "invalid_input" });
  });

  it("at expiry, the value is the intrinsic value", () => {
    expect(must(pnlAt([call("long", 40, 1)], 45, 0, m))).toBe(400);
    expect(must(pnlAt([put("long", 40, 1)], 0, 0.5, m))).toBe(3900); // a price of 0 has nothing left to model
  });
});

describe("rates for the model", () => {
  it("a Treasury yield compounded twice a year, as a continuous rate: 2 ln(1 + y/2)", () => {
    expect(must(continuousFromBondYield(0.05))).toBeCloseTo(0.049385225180742, 14); // 2 × ln(1.025)
    expect(must(continuousFromBondYield(0))).toBe(0);
    expect(continuousFromBondYield(Number.NaN).ok).toBe(false);
  });

  it("the curve at a maturity: straight between the nearest two, flat past the ends", () => {
    const curve = [
      { years: 1 / 12, yield: 0.043 },
      { years: 0.25, yield: 0.042 },
      { years: 0.5, yield: 0.041 },
    ];
    expect(must(curveAt(curve, 2 / 12))).toBeCloseTo(0.0425, 12);
    expect(must(curveAt(curve, 1 / 365))).toBe(0.043);
    expect(must(curveAt(curve, 2))).toBe(0.041);
    expect(curveAt([], 1)).toEqual({ ok: false, reason: "empty" });
  });
});

describe("templates", () => {
  it("round to a listed-looking strike around the price", () => {
    expect([2, 10, 50, 150, 400].map(strikeStep)).toEqual([0.1, 0.5, 1, 5, 10]);
    expect(templateLegs("iron-condor", 412.3).map((l) => [l.kind, l.side, l.strike])).toEqual([
      ["put", "long", 370],
      ["put", "short", 390],
      ["call", "short", 430],
      ["call", "long", 450],
    ]);
    expect(templateLegs("covered-call", 412.3)).toEqual([
      { kind: "stock", side: "long", quantity: 100, strike: 0 },
      { kind: "call", side: "short", quantity: 1, strike: 430 },
    ]);
  });

  it("keep every strike distinct, even for a cheap stock", () => {
    for (const spot of [1.2, 2, 9.9, 24.6, 51, 99.5, 101, 249, 260, 1000]) {
      for (const id of TEMPLATES) {
        const strikes = templateLegs(id, spot)
          .filter((l) => l.kind !== "stock")
          .map((l) => l.strike);
        expect(strikes.every((k) => k > 0)).toBe(true);
        // A straddle's call and put share their strike; every other template's strikes differ.
        expect(new Set(strikes).size).toBe(id === "straddle" ? 1 : strikes.length);
      }
    }
  });
});
