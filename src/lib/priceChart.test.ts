import { describe, expect, it } from "vitest";
import ref from "./__fixtures__/quant-reference.json";
import { ema, rsi, sma } from "./quant";
import {
  DEFAULT_PRICE_CHART,
  levelsOf,
  maSeriesVar,
  parseChartEngine,
  RSI_SERIES_VAR,
  parsePriceChart,
  rangeStart,
  stepCursor,
  studyLines,
  summarize,
  toggleStudy,
  tradeMarks,
} from "./priceChart";
import type { Candle } from "./types";

const bar = (time: string, close: number, high = close + 1, low = close - 1): Candle => ({ time, open: close, high, low, close, volume: 100 });
const days = (dates: string[]) => dates.map((d, i) => bar(d, 10 + i));

describe("timeframes", () => {
  const series = days(["2025-11-28", "2025-12-01", "2026-05-29", "2026-06-01", "2026-10-30", "2026-11-02", "2026-11-30", "2026-12-01"]);
  it("start on the same date their months before the last day (or the next stored day)", () => {
    expect(series[rangeStart(series, "1M")].time).toBe("2026-11-02");
    expect(series[rangeStart(series, "6M")].time).toBe("2026-06-01");
    expect(series[rangeStart(series, "1Y")].time).toBe("2025-12-01");
  });
  it("show everything when the series is shorter than the timeframe", () => {
    expect(rangeStart(series, "5Y")).toBe(0);
    expect(rangeStart([], "1Y")).toBe(0);
  });
});

describe("saved choices", () => {
  it("keep known indicators in the catalog's order and a known style; anything else is the default", () => {
    expect(parsePriceChart({ style: "line", studies: ["rsi", "sma200", "bogus", "sma20", "rsi"] })).toEqual({ style: "line", studies: ["sma20", "sma200", "rsi"] });
    expect(parsePriceChart("nope")).toEqual(DEFAULT_PRICE_CHART);
    expect(parsePriceChart({ style: "bars" })).toEqual(DEFAULT_PRICE_CHART);
  });
  it("the chart engine is ours unless TradingView was picked", () => {
    expect([parseChartEngine("tv"), parseChartEngine("ours"), parseChartEngine(null), parseChartEngine("bogus")]).toEqual(["tv", "ours", "ours", "ours"]);
  });
  it("turn an indicator on and off", () => {
    const on = toggleStudy(DEFAULT_PRICE_CHART, "ema50");
    expect(on.studies).toEqual(["ema50"]);
    expect(toggleStudy(on, "ema50").studies).toEqual([]);
  });
  it("colour follows the length, never the order chosen", () => {
    expect([maSeriesVar("sma20"), maSeriesVar("ema20"), maSeriesVar("sma50"), maSeriesVar("ema200")]).toEqual(["--series-2", "--series-2", "--series-3", "--series-4"]);
    expect(RSI_SERIES_VAR).toBe("--series-5"); // never the price line's --chart-1
  });
});

describe("indicator lines", () => {
  const closes = ref.indicators.closes as number[];
  const series = closes.map((c, i) => bar(`2026-01-${String(i + 1).padStart(2, "0")}`, c));
  it("are the quant module's SMA, EMA and RSI (checked there against the reference) over every stored day", () => {
    const [s20, e20, r] = studyLines(series, ["sma20", "ema20", "rsi"]);
    expect(s20.values).toEqual(sma(closes, 20));
    expect(e20.values).toEqual(ema(closes, 20));
    expect(r.values).toEqual(rsi(closes, 14));
    expect(r.values.at(-1)).toBeCloseTo((ref.indicators.rsi14 as (number | null)[]).at(-1)!, 10);
  });
});

describe("your levels and trades", () => {
  it("levels that are set, in a fixed order", () => {
    expect(levelsOf({ target: 120, stop: 90, entry: null, fairValue: 0 })).toEqual([
      { kind: "stop", price: 90 },
      { kind: "target", price: 120 },
    ]);
    expect(levelsOf(null)).toEqual([]);
  });

  it("trades within the days shown, in today's terms after a split, on the next stored day when theirs has no bar", () => {
    const shown = days(["2026-06-01", "2026-06-02", "2026-06-04", "2026-06-05"]);
    const trades = [
      { symbol: "NVDA", side: "buy" as const, date: "2026-06-03", shares: 10, price: 1000 }, // a holiday here: shown on the 4th
      { symbol: "NVDA", side: "sell" as const, date: "2026-06-05", shares: 50, price: 105 },
      { symbol: "NVDA", side: "buy" as const, date: "2026-05-01", shares: 1, price: 900 }, // before the days shown
      { symbol: "KO", side: "buy" as const, date: "2026-06-02", shares: 5, price: 60 },
    ];
    expect(tradeMarks(trades, [{ symbol: "NVDA", ratio: 10, date: "2026-06-04" }], "NVDA", shown)).toEqual([
      { time: "2026-06-04", side: "buy", shares: 100, price: 100, date: "2026-06-03" },
      { time: "2026-06-05", side: "sell", shares: 50, price: 105, date: "2026-06-05" },
    ]);
  });
});

describe("the summary", () => {
  it("first and last close, the change, the range with its days, and each level against the last close", () => {
    const s = summarize([bar("2026-11-02", 100, 104, 97), bar("2026-11-03", 110, 112, 99), bar("2026-11-04", 120, 121, 115)], [{ kind: "stop", price: 108 }]);
    expect(s).toMatchObject({ from: { time: "2026-11-02", close: 100 }, to: { time: "2026-11-04", close: 120 }, high: { time: "2026-11-04", price: 121 }, low: { time: "2026-11-02", price: 97 } });
    expect(s!.change).toBeCloseTo(0.2, 12);
    expect(s!.levels[0].distance).toBeCloseTo(-0.1, 12); // the stop is 10 % below the last close
    expect(summarize([], [])).toBeNull();
  });
});

describe("keyboard crosshair", () => {
  it("starts at the last day and moves by day, week, month, or to either end, within the series", () => {
    expect(stepCursor(null, "ArrowLeft", 100)).toBe(98);
    expect(stepCursor(10, "ArrowRight", 100)).toBe(11);
    expect(stepCursor(10, "ArrowLeft", 100, true)).toBe(5);
    expect(stepCursor(10, "PageUp", 100)).toBe(0);
    expect(stepCursor(90, "PageDown", 100)).toBe(99);
    expect(stepCursor(50, "Home", 100)).toBe(0);
    expect(stepCursor(50, "End", 100)).toBe(99);
    expect(stepCursor(50, "a", 100)).toBeNull();
    expect(stepCursor(null, "End", 0)).toBeNull();
  });
});
