// Technical indicators on daily bars, oldest first. Series come back aligned with the input:
// a position without enough history before it is null, never 0.
import { allFinite, fail, ok, type Q } from "./result";

export interface HLC {
  high: number;
  low: number;
  close: number;
}

type Series = (number | null)[];

/** Simple moving average of the last n values. */
export function sma(xs: readonly number[], n: number): Series {
  const out: Series = new Array(xs.length).fill(null);
  if (!(n >= 1) || !Number.isInteger(n)) return out;
  let sum = 0;
  for (let i = 0; i < xs.length; i++) {
    sum += xs[i];
    if (i >= n) sum -= xs[i - n];
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
}

/**
 * Exponential moving average, α = 2 ÷ (n + 1), seeded with the simple average of the first n
 * values (the usual charting convention).
 */
export function ema(xs: readonly number[], n: number): Series {
  const out: Series = new Array(xs.length).fill(null);
  if (!(n >= 1) || !Number.isInteger(n) || xs.length < n) return out;
  const a = 2 / (n + 1);
  let prev = xs.slice(0, n).reduce((s, x) => s + x, 0) / n;
  out[n - 1] = prev;
  for (let i = n; i < xs.length; i++) {
    prev = a * xs[i] + (1 - a) * prev;
    out[i] = prev;
  }
  return out;
}

/**
 * Relative strength index with Wilder's smoothing (Wilder, 1978): the first average gain and loss
 * are simple averages of the first n changes; then avg = (avg × (n − 1) + today) ÷ n.
 * RSI = 100 − 100 ÷ (1 + avg gain ÷ avg loss); 100 when there were no losses; null when the
 * price didn't move at all over the window.
 */
export function rsi(closes: readonly number[], n = 14): Series {
  const out: Series = new Array(closes.length).fill(null);
  if (!(n >= 1) || !Number.isInteger(n) || closes.length <= n) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= n; i++) {
    const ch = closes[i] - closes[i - 1];
    gain += Math.max(ch, 0);
    loss += Math.max(-ch, 0);
  }
  gain /= n;
  loss /= n;
  const value = () => (loss === 0 ? (gain === 0 ? null : 100) : 100 - 100 / (1 + gain / loss));
  out[n] = value();
  for (let i = n + 1; i < closes.length; i++) {
    const ch = closes[i] - closes[i - 1];
    gain = (gain * (n - 1) + Math.max(ch, 0)) / n;
    loss = (loss * (n - 1) + Math.max(-ch, 0)) / n;
    out[i] = value();
  }
  return out;
}

/** True range: the largest of today's range and the gaps from yesterday's close. Null on the first bar. */
export function trueRange(bars: readonly HLC[]): Series {
  return bars.map((b, i) => (i === 0 ? null : Math.max(b.high - b.low, Math.abs(b.high - bars[i - 1].close), Math.abs(b.low - bars[i - 1].close))));
}

/**
 * Average true range over the last n sessions: the simple average of the last n true ranges
 * (what the plan builder and key levels use for "a normal day's move").
 */
export function atr(bars: readonly HLC[], n = 14): Q<number> {
  if (bars.length === 0) return fail("empty");
  if (!(n >= 1) || !Number.isInteger(n) || !bars.every((b) => allFinite([b.high, b.low, b.close]))) return fail("invalid_input");
  if (bars.length < n + 1) return fail("too_short");
  const tr = trueRange(bars.slice(-(n + 1))).slice(1) as number[];
  return ok(tr.reduce((a, b) => a + b, 0) / n);
}

/** Wilder's ATR series: the first value is the average of the first n true ranges, then smoothed. */
export function atrWilder(bars: readonly HLC[], n = 14): Series {
  const out: Series = new Array(bars.length).fill(null);
  if (!(n >= 1) || !Number.isInteger(n) || bars.length < n + 1) return out;
  const tr = trueRange(bars);
  let prev = 0;
  for (let i = 1; i <= n; i++) prev += tr[i]!;
  prev /= n;
  out[n] = prev;
  for (let i = n + 1; i < bars.length; i++) {
    prev = (prev * (n - 1) + tr[i]!) / n;
    out[i] = prev;
  }
  return out;
}
