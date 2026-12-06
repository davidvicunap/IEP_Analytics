// Returns and growth rates from price or value series (oldest first).
import { allFinite, fail, ok, type Q } from "./result";

/** Periods in a year: trading days for stocks and ETFs, calendar days for crypto (it trades every day). */
export const PERIODS_PER_YEAR = { stock: 252, crypto: 365, week: 52, month: 12 } as const;

function prices(xs: readonly number[]): Q<true> {
  if (xs.length === 0) return fail("empty");
  if (!allFinite(xs) || xs.some((x) => x <= 0)) return fail("invalid_input");
  if (xs.length < 2) return fail("too_short");
  return ok(true);
}

/** r_t = P_t ÷ P_{t−1} − 1. One fewer value than prices. */
export function simpleReturns(xs: readonly number[]): Q<number[]> {
  const c = prices(xs);
  if (!c.ok) return c;
  const out: number[] = [];
  for (let i = 1; i < xs.length; i++) out.push(xs[i] / xs[i - 1] - 1);
  return ok(out);
}

/** r_t = ln(P_t ÷ P_{t−1}). They add up over time: the sum is the log of the total growth. */
export function logReturns(xs: readonly number[]): Q<number[]> {
  const c = prices(xs);
  if (!c.ok) return c;
  const out: number[] = [];
  for (let i = 1; i < xs.length; i++) out.push(Math.log(xs[i] / xs[i - 1]));
  return ok(out);
}

/** The value of `start` compounded by each return: [start, start(1+r1), …]. */
export function growthOf(returns: readonly number[], start = 1): number[] {
  const out = [start];
  for (const r of returns) out.push(out[out.length - 1] * (1 + r));
  return out;
}

/** Total return over the whole series: Π(1 + r) − 1. */
export function totalReturn(returns: readonly number[]): Q<number> {
  if (returns.length === 0) return fail("empty");
  if (!allFinite(returns) || returns.some((r) => r < -1)) return fail("invalid_input");
  return ok(returns.reduce((a, r) => a * (1 + r), 1) - 1);
}

/**
 * Compound annual growth rate: (end ÷ start)^(1 ÷ years) − 1. An end value of 0 is a total loss
 * (−100 %). Years must be positive.
 */
export function cagr(start: number, end: number, years: number): Q<number> {
  if (![start, end, years].every(Number.isFinite) || !(start > 0) || end < 0 || !(years > 0)) return fail("invalid_input");
  return ok((end / start) ** (1 / years) - 1);
}

/** CAGR of a value series sampled every period (years = (n − 1) ÷ periods per year). */
export function cagrOfSeries(values: readonly number[], periodsPerYear: number): Q<number> {
  const c = prices(values);
  if (!c.ok) return c;
  return cagr(values[0], values[values.length - 1], (values.length - 1) / periodsPerYear);
}

/** Geometric average return per year from periodic returns: Π(1 + r)^(P ÷ n) − 1. */
export function annualizedReturn(returns: readonly number[], periodsPerYear: number): Q<number> {
  const t = totalReturn(returns);
  if (!t.ok) return t;
  if (!(periodsPerYear > 0)) return fail("invalid_input");
  return ok((1 + t.value) ** (periodsPerYear / returns.length) - 1);
}

/** Years between two ISO dates, counting 365.25 days a year. */
export function yearsBetween(fromIso: string, toIso: string): number {
  return (Date.parse(toIso) - Date.parse(fromIso)) / (365.25 * 86_400_000);
}

/**
 * Momentum "12 minus 1": the return from a year ago to a month ago, P_{t−21} ÷ P_{t−252} − 1 in
 * market days. The latest month is left out, where prices tend to reverse (Jegadeesh and Titman
 * 1993, "Returns to Buying Winners and Selling Losers", Journal of Finance 48(1); the usual
 * academic momentum factor).
 */
export function momentum(xs: readonly number[], lookback = 252, skip = 21): Q<number> {
  const p = prices(xs);
  if (!p.ok) return p;
  if (!(lookback > skip && skip >= 0)) return fail("invalid_input");
  if (xs.length < lookback + 1) return fail("too_short");
  const n = xs.length - 1;
  return ok(xs[n - skip] / xs[n - lookback] - 1);
}
