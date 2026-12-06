import { describe, expect, it } from "vitest";
import { badLegs, blankLeg, changeKind, payoffCurve, pastVolatility, priceRange, pricedLegs, rateForExpiry, readiness, templateToLab, whereAtExpiry, type LabLeg } from "./optionsLab";
import { blackScholes } from "./quant/options";
import { must } from "./quant/result";
import { pnlAt, type Leg } from "./quant/strategy";

const inputs = { spot: 100, days: 30, vol: 0.25, rate: 0.04, dividendYield: 0.01 };
const ready = () => {
  const r = readiness(inputs);
  if (!r.ok) throw new Error(r.missing.join());
  return r;
};
const leg = (p: Partial<LabLeg>): LabLeg => ({ id: "x", kind: "call", side: "long", quantity: 1, strike: 100, price: null, ...p });

describe("what the lab needs first", () => {
  it("a price, days to expiry, a volatility, a rate and a dividend yield", () => {
    expect(readiness(inputs)).toMatchObject({ ok: true, years: 30 / 365, market: { rate: 0.04, dividendYield: 0.01, vol: 0.25 } });
    expect(readiness({ spot: null, days: 0, vol: 0, rate: null, dividendYield: -0.01 })).toEqual({ ok: false, missing: ["spot", "days", "vol", "rate", "dividendYield"] });
    expect(readiness({ ...inputs, days: 2.5 })).toEqual({ ok: false, missing: ["days"] });
    // A negative rate is a rate; a 5,000 % one is a typo.
    expect(readiness({ ...inputs, rate: -0.005 }).ok).toBe(true);
    expect(readiness({ ...inputs, rate: 50 })).toEqual({ ok: false, missing: ["rate"] });
  });

  it("names legs it can't price: no quantity, an option without a strike, a negative premium", () => {
    expect(badLegs([leg({ id: "a" }), leg({ id: "b", quantity: null }), leg({ id: "c", strike: null }), leg({ id: "d", kind: "stock", strike: null }), leg({ id: "e", price: -1 })])).toEqual(["b", "c", "e"]);
  });
});

describe("premiums", () => {
  it("the model's today, in cents, until you type one; stock at the price", () => {
    const r = ready();
    const bs = must(blackScholes({ type: "call", spot: 100, strike: 105, years: 30 / 365, rate: 0.04, vol: 0.25, dividendYield: 0.01 })).price;
    const p = must(pricedLegs([leg({ strike: 105 }), leg({ kind: "put", side: "short", price: 2.5 }), leg({ kind: "stock", strike: null, quantity: 100 })], r));
    expect(p.legs.map((l) => l.price)).toEqual([Math.round(bs * 100) / 100, 2.5, 100]);
    expect(p.model).toEqual([true, false, true]);
    expect(pricedLegs([], r)).toEqual({ ok: false, reason: "empty" });
    expect(pricedLegs([leg({ strike: null })], r)).toEqual({ ok: false, reason: "invalid_input" });
  });
});

describe("the payoff curve", () => {
  it("covers the price ±30 % and every strike and breakeven", () => {
    expect(priceRange(100, [], [])).toEqual([70, 130]);
    const [lo, hi] = priceRange(100, [50, 160], [180]);
    expect(lo).toBeCloseTo(45, 12);
    expect(hi).toBeCloseTo(189, 12);
    expect(priceRange(10, [1], [])[0]).toBeCloseTo(0.9, 12);
  });

  it("is the position's profit or loss at each price, with the strikes on it so the corners stay sharp", () => {
    const r = ready();
    const legs = must(pricedLegs([leg({ strike: 97.5 }), leg({ side: "short", strike: 105 })], r)).legs;
    const curve = must(payoffCurve(legs, [70, 130], 15 / 365, r.market, 13));
    expect(curve.map((c) => c.price)).toContain(97.5);
    expect(curve.map((c) => c.price)).toContain(105);
    for (const c of curve) {
      expect(c.expiry).toBeCloseTo(must(pnlAt(legs, c.price, 0, r.market)), 10);
      expect(c.before!).toBeCloseTo(must(pnlAt(legs, c.price, 15 / 365, r.market)), 10);
    }
    expect(must(payoffCurve(legs, [70, 130], 0, r.market, 5)).every((c) => c.before === null)).toBe(true);
    expect(payoffCurve(legs, [130, 70], 0.1, r.market)).toEqual({ ok: false, reason: "invalid_input" });
  });
});

describe("inputs from data", () => {
  it("the rate for an expiry: the Treasury curve at that maturity, made continuous", () => {
    const curve = [
      { years: 1 / 12, yield: 0.0431 },
      { years: 3 / 12, yield: 0.0425 },
    ];
    // 60 days sits between the 1- and 3-month yields.
    const y = 0.0431 + ((0.0425 - 0.0431) * (60 / 365 - 1 / 12)) / (3 / 12 - 1 / 12);
    expect(must(rateForExpiry(curve, 60))).toBeCloseTo(2 * Math.log(1 + y / 2), 14);
  });

  it("a starting volatility from the past year's daily log returns", () => {
    // Log returns of exactly +a and −a in turn: mean 0, sample deviation a·√(n/(n−1)).
    const a = 0.01;
    const closes = Array.from({ length: 400 }, (_, i) => 100 * Math.exp(i % 2 === 0 ? 0 : a));
    const n = 252;
    expect(must(pastVolatility(closes))).toBeCloseTo(a * Math.sqrt(n / (n - 1)) * Math.sqrt(252), 12);
    expect(pastVolatility(closes.slice(0, 50))).toEqual({ ok: false, reason: "too_short" });
  });
});

describe("building a position", () => {
  it("a template's legs carry the model's premium until you type one", () => {
    const legs = templateToLab("collar", 412.3);
    expect(legs.map((l) => [l.kind, l.side, l.quantity, l.strike, l.price])).toEqual([
      ["stock", "long", 100, null, null],
      ["put", "long", 1, 390, null],
      ["call", "short", 1, 430, null],
    ]);
    expect(new Set(legs.map((l) => l.id)).size).toBe(3);
  });

  it("a new leg is a call at the last option's strike, or at the money", () => {
    expect(blankLeg(412.3, [])).toMatchObject({ kind: "call", side: "long", quantity: 1, strike: 410, price: null });
    expect(blankLeg(412.3, templateToLab("bull-call-spread", 412.3)).strike).toBe(430);
    expect(blankLeg(null, []).strike).toBeNull();
  });
});

describe("editing legs", () => {
  it("a contract becomes its 100 shares and back; an option takes the last strike; the price goes back to the model's", () => {
    const call = leg({ id: "a", quantity: 2, strike: 105, price: 3 });
    expect(changeKind(call, "stock", 100, [call])).toEqual({ ...call, kind: "stock", quantity: 200, strike: null, price: null });
    const shares = leg({ id: "s", kind: "stock", quantity: 150, strike: null, price: 99 });
    expect(changeKind(shares, "put", 100, [shares])).toEqual({ ...shares, kind: "put", quantity: 2, strike: 100, price: null });
    expect(changeKind(call, "put", 100, [call])).toMatchObject({ kind: "put", quantity: 2, strike: 105, price: null });
    expect(changeKind(call, "call", 100, [call])).toBe(call);
  });
});

describe("where the best and worst cases are", () => {
  const L = (p: Partial<Leg>): Leg => ({ kind: "call", side: "long", quantity: 1, strike: 30, price: 3, ...p });
  it("stretches of prices, open-ended above when the payoff is flat there", () => {
    // Hull's bull spread: −200 from 0 to 30, +300 from 35 up.
    const bull = [L({}), L({ side: "short", strike: 35, price: 1 })];
    expect(whereAtExpiry(bull, -200)).toEqual([{ from: 0, to: 30 }]);
    expect(whereAtExpiry(bull, 300)).toEqual([{ from: 35, to: Infinity }]);
    // Hull's butterfly: +400 at 60 only.
    const fly = [L({ strike: 55, price: 10 }), L({ side: "short", strike: 60, price: 7, quantity: 2 }), L({ strike: 65, price: 5 })];
    expect(whereAtExpiry(fly, 400)).toEqual([{ from: 60, to: 60 }]);
    // The butterfly's worst, −100, is at 55 or below and at 65 or above.
    expect(whereAtExpiry(fly, -100)).toEqual([
      { from: 0, to: 55 },
      { from: 65, to: Infinity },
    ]);
    // A covered call's worst is the stock at 0.
    expect(whereAtExpiry([L({ kind: "stock", quantity: 100, strike: 0, price: 50 }), L({ side: "short", strike: 55, price: 2 })], -4800)).toEqual([{ from: 0, to: 0 }]);
    expect(whereAtExpiry(bull, 12345)).toEqual([]);
  });
});
