import { describe, expect, it } from "vitest";
import ref from "./__fixtures__/quant-reference.json";
import { atr } from "./quant";
import { must } from "./quant/result";
import { MIN_TRADES, sizePosition, tradeOdds, type SizerInput } from "./sizer";
import type { ClosedTrade } from "./trades";

const base: SizerInput = { account: 10_000, entry: 50, direction: "up", stop: { kind: "price", price: 48 }, risk: { kind: "fixed", pct: 0.01 }, fractions: false };
const sized = (over: Partial<SizerInput>) => {
  const r = sizePosition({ ...base, ...over });
  if (!r.ok) throw new Error(JSON.stringify(r));
  return r.value;
};

describe("fixed share of the account", () => {
  it("hand-checked: 1 % of 10,000 with a stop 2 below a 50 entry is 50 shares, 2,500 in the position, 100 at risk", () => {
    expect(sized({})).toMatchObject({ stop: 48, riskFraction: 0.01, kelly: null, kellyHigh: false, concentrated: false, size: { shares: 50, positionValue: 2500, moneyAtRisk: 100, fractionOfAccount: 0.25 } });
  });

  it("an expected fall puts the stop above the entry", () => {
    expect(sized({ direction: "down", stop: { kind: "price", price: 53 } }).size.shares).toBe(33); // 100 ÷ 3
    expect(sized({ direction: "down", stop: { kind: "price", price: 53 }, fractions: true }).size.shares).toBe(33.333);
  });

  it("says which inputs are missing or out of range, all at once", () => {
    expect(sizePosition({ ...base, account: null, entry: 0, risk: { kind: "fixed", pct: 1.5 } })).toEqual({ ok: false, issues: ["account", "entry", "pct"] });
    expect(sizePosition({ ...base, stop: { kind: "price", price: 55 } })).toEqual({ ok: false, issues: ["stopSide"] });
    expect(sizePosition({ ...base, stop: { kind: "price", price: 50 } })).toEqual({ ok: false, issues: ["stopSide"] });
    expect(sizePosition({ ...base, stop: { kind: "price", price: null } })).toEqual({ ok: false, issues: ["stop"] });
  });

  it("hand-checked: the plan's target 56 gains 6 a share on 50 shares, 300, three times the 100 at risk", () => {
    expect(sized({ target: 56 }).reward).toEqual({ money: 300, ratio: 3 });
    // An expected fall gains below the entry: 33 shares × 9 = 297, 3 times the 3 a share at risk.
    expect(sized({ direction: "down", stop: { kind: "price", price: 53 }, target: 41 }).reward).toEqual({ money: 297, ratio: 3 });
    // No target, or one on the losing side: nothing to gain is said.
    expect(sized({}).reward).toBeNull();
    expect(sized({ target: 45 }).reward).toBeNull();
  });
});

describe("ATR stop", () => {
  const I = ref.indicators;
  const a = must(atr(I.bars, 14));

  it("n average true ranges from the entry, with the reference ATR (14 days)", () => {
    expect(a).toBeCloseTo(I.atr14, 12);
    const entry = I.bars[I.bars.length - 1].close;
    const s = sized({ entry, stop: { kind: "atr", atr: a, multiple: 2 } });
    expect(s.stop).toBeCloseTo(Math.round((entry - 2 * I.atr14) * 100) / 100, 10);
    expect(s.size.perShare).toBeCloseTo(entry - s.stop, 10);
    expect(s.size.shares).toBe(Math.floor(100 / (entry - s.stop)));
  });

  it("hand-checked: 2 × 2.50 below 100 is 95; above it for an expected fall", () => {
    expect(sized({ entry: 100, stop: { kind: "atr", atr: 2.5, multiple: 2 } }).stop).toBe(95);
    expect(sized({ entry: 100, direction: "down", stop: { kind: "atr", atr: 2.5, multiple: 2 } }).stop).toBe(105);
  });

  it("refuses a missing ATR, a multiple out of range, and a stop that would reach zero", () => {
    expect(sizePosition({ ...base, stop: { kind: "atr", atr: null, multiple: 2 } })).toEqual({ ok: false, issues: ["atr"] });
    expect(sizePosition({ ...base, stop: { kind: "atr", atr: 2.5, multiple: 0 } })).toEqual({ ok: false, issues: ["multiple"] });
    expect(sizePosition({ ...base, stop: { kind: "atr", atr: 2.5, multiple: 11 } })).toEqual({ ok: false, issues: ["multiple"] });
    expect(sizePosition({ ...base, entry: 4, stop: { kind: "atr", atr: 2.5, multiple: 2 } })).toEqual({ ok: false, issues: ["multiple"] });
  });
});

describe("Kelly", () => {
  it("Thorp's coin (p = 0.6 at even odds): full Kelly 20 %, half 10 %, quarter 5 % of the account at risk", () => {
    const kelly = (multiple: 1 | 0.5 | 0.25) => sized({ risk: { kind: "kelly", winRate: 0.6, payoff: 1, multiple } });
    expect(kelly(1).kelly!.full).toBeCloseTo(0.2, 15);
    expect(kelly(1).riskFraction).toBeCloseTo(0.2, 15);
    expect(kelly(0.5).riskFraction).toBeCloseTo(0.1, 15);
    expect(kelly(0.25).riskFraction).toBeCloseTo(0.05, 15);
    // Half Kelly: 1,000 at risk ÷ 2 a share = 500 shares, but 10,000 pays for 200: capped.
    expect(kelly(0.5).size).toMatchObject({ shares: 200, capped: true, positionValue: 10_000, moneyAtRisk: 400 });
    expect(kelly(0.5).concentrated).toBe(true);
  });

  it("warns above 25 % of the account at risk (a fair coin paying 3 to 1: full Kelly 33 %)", () => {
    const r = (multiple: 1 | 0.5) => sized({ risk: { kind: "kelly", winRate: 0.5, payoff: 3, multiple } });
    expect(r(1).kelly!.full).toBeCloseTo(1 / 3, 15);
    expect(r(1).kellyHigh).toBe(true);
    expect(r(0.5).kellyHigh).toBe(false);
  });

  it("odds that don't favour the idea size nothing, and say Kelly's value", () => {
    const r = sizePosition({ ...base, risk: { kind: "kelly", winRate: 0.4, payoff: 1, multiple: 0.5 } });
    expect(r).toMatchObject({ ok: false, noEdge: true });
    expect(r.ok === false && "kelly" in r && r.kelly).toBeCloseTo(-0.2, 15);
  });

  it("refuses a win rate outside (0, 100 %) and a payoff that isn't positive", () => {
    expect(sizePosition({ ...base, risk: { kind: "kelly", winRate: 1, payoff: 0, multiple: 0.5 } })).toEqual({ ok: false, issues: ["winRate", "payoff"] });
    expect(sizePosition({ ...base, risk: { kind: "kelly", winRate: null, payoff: 2, multiple: 0.5 } })).toEqual({ ok: false, issues: ["winRate"] });
  });
});

describe("your own odds", () => {
  const trade = (ret: number, i: number): ClosedTrade => ({ symbol: "KO", shares: 10, buyDate: "2026-01-02", buyPrice: 60, sellDate: `2026-${String((i % 12) + 1).padStart(2, "0")}-15`, sellPrice: 60 * (1 + ret), stop: null, pnl: 600 * ret, ret, r: null, days: 30 });

  it(`needs ${MIN_TRADES} closed trades`, () => {
    expect(tradeOdds(Array.from({ length: MIN_TRADES - 1 }, (_, i) => trade(0.1, i)))).toEqual({ ok: false, issue: "tooFew", n: MIN_TRADES - 1 });
  });

  it("hand-checked: 12 wins of +10 %, 7 losses of −5 % and one at break-even: win rate 60 %, payoff 2", () => {
    const rets = [...Array(12).fill(0.1), ...Array(7).fill(-0.05), 0];
    const o = tradeOdds(rets.map(trade));
    expect(o.ok).toBe(true);
    if (!o.ok) return;
    expect(o.value).toMatchObject({ n: 20, wins: 12, losses: 7, from: "2026-01-15", to: "2026-12-15" });
    expect(o.value.winRate).toBeCloseTo(0.6, 15);
    expect(o.value.payoff).toBeCloseTo(2, 12);
    // Kelly on those odds: 0.6 − 0.4 ÷ 2 = 40 %.
    expect(sized({ risk: { kind: "kelly", winRate: o.value.winRate, payoff: o.value.payoff, multiple: 1 } }).kelly!.full).toBeCloseTo(0.4, 12);
  });

  it("can't give a payoff without both winners and losers", () => {
    expect(tradeOdds(Array.from({ length: 20 }, (_, i) => trade(0.1, i)))).toMatchObject({ ok: false, issue: "noLosses" });
    expect(tradeOdds(Array.from({ length: 20 }, (_, i) => trade(-0.1, i)))).toMatchObject({ ok: false, issue: "noWins" });
  });
});
