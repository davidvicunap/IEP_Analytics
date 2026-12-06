import { describe, expect, it } from "vitest";
import { coinMatches, coinStats, cryptoSettledDay, isCrypto, yearOf } from "./crypto";
import type { Candle } from "./types";

const day = (i: number) => new Date(Date.UTC(2025, 0, 1 + i)).toISOString().slice(0, 10);
const candles = (closes: number[]): Candle[] => closes.map((close, i) => ({ time: day(i), open: close, high: close, low: close, close, volume: 0 }));

describe("coins", () => {
  it("knows BTC and ETH by their dollar pairs", () => {
    expect(isCrypto("BTCUSD")).toBe(true);
    expect(isCrypto("ETHUSD")).toBe(true);
    // BTC alone is an ETF's ticker: a stock.
    expect(isCrypto("BTC")).toBe(false);
  });

  it("finds coins by symbol, code, name or the word crypto", () => {
    const codes = (q: string) => coinMatches(q).map((c) => c.code);
    expect(codes("btc")).toEqual(["BTC"]);
    expect(codes("BTCUSD")).toEqual(["BTC"]);
    expect(codes("bitc")).toEqual(["BTC"]);
    expect(codes("Ethereum")).toEqual(["ETH"]);
    expect(codes("eth")).toEqual(["ETH"]);
    expect(codes("cripto")).toEqual(["BTC", "ETH"]);
    expect(codes("b")).toEqual([]);
    expect(codes("KO")).toEqual([]);
    expect(codes("bi")).toEqual([]);
  });

  it("counts 365 days a year only when every series is a coin", () => {
    expect(yearOf(["BTCUSD"])).toBe(365);
    expect(yearOf(["BTCUSD", "ETHUSD"])).toBe(365);
    expect(yearOf(["BTCUSD", "KO"])).toBe(252);
    expect(yearOf([])).toBe(252);
  });

  it("settles a day an hour after midnight UTC, weekends included", () => {
    // Sunday 6 December 2026.
    expect(cryptoSettledDay(new Date("2026-12-06T00:30:00Z"))).toBe("2026-12-04");
    expect(cryptoSettledDay(new Date("2026-12-06T01:00:00Z"))).toBe("2026-12-05");
    expect(cryptoSettledDay(new Date("2026-12-06T23:59:00Z"))).toBe("2026-12-05");
  });
});

describe("a coin's figures", () => {
  it("measures the year from the close on or before 365 days back", () => {
    // 401 days: 100 for the first 36, then +1 a day.
    const closes = Array.from({ length: 401 }, (_, i) => (i < 36 ? 100 : 100 + (i - 35)));
    const s = coinStats(candles(closes))!;
    expect(s.to).toBe(day(400));
    expect(s.from).toBe(day(35));
    expect(s.oneYear.ok && s.oneYear.value).toBeCloseTo(465 / 100 - 1, 12);
  });

  it("annualizes the year's daily returns with √365", () => {
    // Returns alternate +2% and −1%: the sample deviation is |a − b| / 2 × √(n / (n − 1)).
    const closes = [100];
    for (let i = 0; i < 366; i++) closes.push(closes[i] * (i % 2 === 0 ? 1.02 : 0.99));
    const s = coinStats(candles(closes))!;
    const n = 366;
    const sd = (0.03 / 2) * Math.sqrt(n / (n - 1));
    expect(s.volatility.ok && s.volatility.value).toBeCloseTo(sd * Math.sqrt(365), 10);
    expect(s.worstDay.ok && s.worstDay.value.change).toBeCloseTo(-0.01, 12);
  });

  it("finds the worst fall over everything stored and the worst day of the year", () => {
    const closes = [100, 120, 60, 90, 150, ...Array.from({ length: 400 }, () => 150)];
    closes[300] = 135;
    const s = coinStats(candles(closes))!;
    expect(s.worstFall.ok && s.worstFall.value.depth).toBeCloseTo(0.5, 12);
    expect(s.worstFall.ok && s.worstFall.value.trough).toBe(day(2));
    expect(s.worstDay.ok && s.worstDay.value.date).toBe(day(300));
    expect(s.worstDay.ok && s.worstDay.value.change).toBeCloseTo(-0.1, 12);
  });

  it("says when there isn't a year", () => {
    const s = coinStats(candles([100, 101, 102]))!;
    expect(s.oneYear).toEqual({ ok: false, reason: "too_short" });
    expect(s.volatility.ok).toBe(false);
    expect(s.worstFall.ok).toBe(true);
    expect(coinStats(candles([100]))).toBeNull();
  });
});
