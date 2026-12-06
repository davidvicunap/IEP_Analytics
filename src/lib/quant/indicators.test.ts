import { describe, expect, it } from "vitest";
import ref from "../__fixtures__/quant-reference.json";
import { atr, atrWilder, ema, rsi, sma, trueRange } from "./indicators";
import { must } from "./result";

const I = ref.indicators;

const close = (a: (number | null)[], b: (number | null)[], digits: number) => {
  expect(a.length).toBe(b.length);
  a.forEach((x, i) => (b[i] === null ? expect(x).toBeNull() : expect(x!).toBeCloseTo(b[i]!, digits)));
};

describe("moving averages", () => {
  it("hand-checked on 1…5 over 3 periods", () => {
    expect(sma([1, 2, 3, 4, 5], 3)).toEqual([null, null, 2, 3, 4]);
    // EMA: seeded with the SMA (2); α = 2 ÷ 4 = 0.5 → 0.5 × 4 + 0.5 × 2 = 3, then 4.
    expect(ema([1, 2, 3, 4, 5], 3)).toEqual([null, null, 2, 3, 4]);
    expect(ema([10, 10, 10, 13], 3)).toEqual([null, null, 10, 11.5]);
  });

  it("agree with the Python reference", () => {
    close(sma(I.closes, 10), I.sma10, 12);
    close(ema(I.closes, 10), I.ema10, 12);
  });

  it("fewer values than the window gives nulls, never 0", () => {
    expect(sma([1, 2], 3)).toEqual([null, null]);
    expect(ema([1, 2], 3)).toEqual([null, null]);
  });
});

describe("RSI (Wilder)", () => {
  it("agrees with the reference on the classic 14-day example", () => {
    close(rsi(I.closes, 14), I.rsi14, 10);
    // The first value: 14 changes, average gain 0.2386, average loss 0.0996 → 70.46.
    expect(rsi(I.closes, 14)[14]!).toBeCloseTo(70.46, 2);
  });

  it("is 100 with no losses, and has no value when the price doesn't move", () => {
    expect(rsi([1, 2, 3, 4], 3)[3]).toBe(100);
    expect(rsi([5, 5, 5, 5], 3)[3]).toBeNull();
    expect(rsi([1, 2, 3], 3)).toEqual([null, null, null]);
  });
});

describe("average true range", () => {
  it("hand-checked true range: the gap from yesterday's close counts", () => {
    const bars = [
      { high: 10, low: 9, close: 9.5 },
      { high: 12, low: 11, close: 11.5 }, // gap up: 12 − 9.5 = 2.5 > range 1
      { high: 11.8, low: 10.2, close: 11 }, // range 1.6
    ];
    expect(trueRange(bars)).toEqual([null, 2.5, expect.closeTo(1.6, 12)]);
    expect(must(atr(bars, 2))).toBeCloseTo(2.05, 12);
  });

  it("agrees with the Python reference (simple and Wilder)", () => {
    expect(must(atr(I.bars, 14))).toBeCloseTo(I.atr14, 12);
    close(atrWilder(I.bars, 14), I.atrWilder14, 12);
  });

  it("needs n + 1 bars", () => {
    expect(atr(I.bars.slice(0, 14), 14)).toEqual({ ok: false, reason: "too_short" });
    expect(atr([], 14)).toEqual({ ok: false, reason: "empty" });
  });
});
