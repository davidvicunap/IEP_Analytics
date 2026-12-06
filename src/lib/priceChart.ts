// Our price chart's model, pure and tested: the timeframes, the indicator lines (moving averages
// and RSI over the whole stored history, so a 200-day average is right from the first visible
// day), your levels and trades in today's terms after splits, the text summary, and the
// keyboard crosshair. Drawing is components/chart/PriceChart.tsx.
import { MA_LENGTHS, type PriceStudy } from "./priceChartPrefs";
import { ema, rsi, sma } from "./quant/indicators";
import type { Split } from "./splits";
import type { Candle } from "./types";

export const TIMEFRAMES = ["1M", "3M", "6M", "1Y", "5Y"] as const;
export type Timeframe = (typeof TIMEFRAMES)[number];
export const DEFAULT_TIMEFRAME: Timeframe = "1Y";
const MONTHS: Record<Timeframe, number> = { "1M": 1, "3M": 3, "6M": 6, "1Y": 12, "5Y": 60 };

/** Index of the first day shown: from the same date the timeframe's months before the last day (the whole series if shorter). */
export function rangeStart(days: readonly Candle[], tf: Timeframe): number {
  const last = days.at(-1);
  if (!last) return 0;
  const d = new Date(`${last.time}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - MONTHS[tf]);
  const from = d.toISOString().slice(0, 10);
  const i = days.findIndex((c) => c.time >= from);
  return i === -1 ? 0 : i;
}

// ---- Saved choices (priceChartPrefs.ts, re-exported) ------------------------------------------

export * from "./priceChartPrefs";

// ---- Indicator lines ---------------------------------------------------------------------------

export type MovingAverage = Exclude<PriceStudy, "rsi">;
export const maKind = (s: MovingAverage) => (s.startsWith("sma") ? "sma" : "ema");
export const maLength = (s: MovingAverage) => Number(s.slice(3)) as (typeof MA_LENGTHS)[number];
/** Colour follows the length (20, 50, 200: --series-2, -3, -4); simple averages are solid, exponential dashed. */
export const maSeriesVar = (s: MovingAverage) => `--series-${MA_LENGTHS.indexOf(maLength(s)) + 2}`;
export const RSI_LENGTH = 14;
/** RSI's own colour: the next categorical step after the averages', so it never looks like the price line. */
export const RSI_SERIES_VAR = "--series-5";
/** RSI's conventional bands: above 70 often read as stretched up, below 30 as stretched down. */
export const RSI_BANDS = [30, 70] as const;

export interface Line {
  study: PriceStudy;
  /** Aligned with the days; null where there isn't enough history before it. */
  values: (number | null)[];
}

/** The chosen indicators over every stored day (computed once, sliced to the timeframe when drawn). */
export function studyLines(days: readonly Candle[], studies: readonly PriceStudy[]): Line[] {
  const closes = days.map((c) => c.close);
  return studies.map((study) => {
    if (study === "rsi") return { study, values: rsi(closes, RSI_LENGTH) };
    const n = maLength(study);
    return { study, values: maKind(study) === "sma" ? sma(closes, n) : ema(closes, n) };
  });
}

// ---- Your levels and trades ---------------------------------------------------------------------

export const LEVEL_KINDS = ["entry", "stop", "target", "fairValue"] as const;
export type LevelKind = (typeof LEVEL_KINDS)[number];
export interface Level {
  kind: LevelKind;
  price: number;
}

/** The notebook's levels that are set, in a fixed order. */
export function levelsOf(note: Partial<Record<LevelKind, number | null>> | null | undefined): Level[] {
  if (!note) return [];
  return LEVEL_KINDS.flatMap((kind) => {
    const price = note[kind];
    return typeof price === "number" && Number.isFinite(price) && price > 0 ? [{ kind, price }] : [];
  });
}

export interface TradeLike {
  symbol: string;
  side: "buy" | "sell";
  date: string;
  shares: number;
  price: number;
}

export interface TradeMark {
  /** The chart day it sits on: the trade's day, or the next stored day (a trade on a day with no bar). */
  time: string;
  side: "buy" | "sell";
  shares: number;
  /** In today's terms after splits. */
  price: number;
  date: string;
}

/**
 * This stock's buys and sells within the days shown, in today's terms (a trade before a split:
 * price ÷ ratio, shares × ratio), placed on the trade's day or the next stored one.
 */
export function tradeMarks(trades: readonly TradeLike[], splits: readonly Split[], symbol: string, days: readonly Candle[]): TradeMark[] {
  if (!days.length) return [];
  const first = days[0].time;
  const last = days[days.length - 1].time;
  const mine = splits.filter((s) => s.symbol === symbol);
  return trades
    .filter((t) => t.symbol === symbol && t.date >= first && t.date <= last)
    .map((t) => {
      const ratio = mine.filter((s) => t.date < s.date).reduce((r, s) => r * s.ratio, 1);
      const day = days.find((c) => c.time >= t.date)!;
      return { time: day.time, side: t.side, shares: t.shares * ratio, price: t.price / ratio, date: t.date };
    })
    .sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
}

// ---- What the chart shows, in words -------------------------------------------------------------

export interface ChartSummary {
  from: { time: string; close: number };
  to: { time: string; close: number };
  /** Last close against the first, as a fraction. */
  change: number;
  high: { time: string; price: number };
  low: { time: string; price: number };
  /** Each level against the last close: (level − close) ÷ close. Positive: the level is above. */
  levels: (Level & { distance: number })[];
}

export function summarize(days: readonly Candle[], levels: readonly Level[]): ChartSummary | null {
  if (!days.length) return null;
  const a = days[0];
  const z = days[days.length - 1];
  let high = { time: a.time, price: a.high };
  let low = { time: a.time, price: a.low };
  for (const c of days) {
    if (c.high > high.price) high = { time: c.time, price: c.high };
    if (c.low < low.price) low = { time: c.time, price: c.low };
  }
  return {
    from: { time: a.time, close: a.close },
    to: { time: z.time, close: z.close },
    change: z.close / a.close - 1,
    high,
    low,
    levels: levels.map((l) => ({ ...l, distance: (l.price - z.close) / z.close })),
  };
}

// ---- Keyboard crosshair -------------------------------------------------------------------------

/** One trading week, and about a month, of steps. */
const WEEK = 5;
const MONTH = 21;

/**
 * The day the keyboard crosshair moves to: arrows one day, Page Up/Down about a month
 * (Shift+arrows a week), Home/End the first and last day. Null for keys it doesn't use.
 */
export function stepCursor(i: number | null, key: string, len: number, shift = false): number | null {
  if (len === 0) return null;
  const at = i ?? len - 1;
  const clamp = (x: number) => Math.min(len - 1, Math.max(0, x));
  switch (key) {
    case "ArrowLeft":
      return clamp(at - (shift ? WEEK : 1));
    case "ArrowRight":
      return clamp(at + (shift ? WEEK : 1));
    case "PageUp":
      return clamp(at - MONTH);
    case "PageDown":
      return clamp(at + MONTH);
    case "Home":
      return 0;
    case "End":
      return len - 1;
    default:
      return null;
  }
}
