// A portfolio from its holdings: its return each period at fixed weights, each holding's share of
// the risk, returns over a longer horizon (for a 10-day VaR), and the time-weighted return of a
// record with money going in and out. Inputs are periodic simple returns, oldest first.
import { allFinite, fail, ok, type Q } from "./result";

/**
 * r_p,t = Σ w_i · r_i,t: the portfolio's return each period with its weights held fixed (as if
 * brought back to them every period). `returns[i]` is holding i's series; all the same length.
 */
export function portfolioReturns(weights: readonly number[], returns: readonly (readonly number[])[]): Q<number[]> {
  if (weights.length === 0) return fail("empty");
  if (weights.length !== returns.length) return fail("length_mismatch");
  const n = returns[0].length;
  if (returns.some((r) => r.length !== n)) return fail("length_mismatch");
  if (n === 0) return fail("empty");
  if (!allFinite(weights) || returns.some((r) => !allFinite(r) || r.some((x) => x < -1))) return fail("invalid_input");
  const out = new Array<number>(n).fill(0);
  weights.forEach((w, i) => {
    for (let t = 0; t < n; t++) out[t] += w * returns[i][t];
  });
  return ok(out);
}

/**
 * Each holding's share of the portfolio's variance: w_i (Σw)_i ÷ wᵀΣw (Euler's allocation). They
 * add up to 1; a negative share is a holding that lowers the risk of the rest.
 */
export function riskShares(weights: readonly number[], cov: readonly (readonly number[])[]): Q<number[]> {
  const k = weights.length;
  if (k === 0) return fail("empty");
  if (cov.length !== k || cov.some((row) => row.length !== k)) return fail("length_mismatch");
  if (!allFinite(weights) || cov.some((row) => !allFinite(row))) return fail("invalid_input");
  const sw = cov.map((row) => row.reduce((s, c, j) => s + c * weights[j], 0));
  const total = weights.reduce((s, w, i) => s + w * sw[i], 0);
  if (!(total > 0)) return fail("zero_variance");
  return ok(weights.map((w, i) => (w * sw[i]) / total));
}

/** Compounded returns over every window of `h` periods, overlapping: (1 + r_t)…(1 + r_{t+h−1}) − 1. */
export function horizonReturns(rs: readonly number[], h: number): Q<number[]> {
  if (!Number.isInteger(h) || h < 1) return fail("invalid_input");
  if (rs.length === 0) return fail("empty");
  if (!allFinite(rs) || rs.some((r) => r < -1)) return fail("invalid_input");
  if (rs.length < h) return fail("too_short");
  const out: number[] = [];
  for (let i = 0; i + h <= rs.length; i++) {
    let g = 1;
    for (let j = i; j < i + h; j++) g *= 1 + rs[j];
    out.push(g - 1);
  }
  return ok(out);
}

export interface ValuedDay {
  /** What the holdings are worth at the day's close. */
  value: number;
  /** Money put in that day: buys, fees included. */
  inflow: number;
  /** Money taken out that day: sales, after fees. */
  outflow: number;
}

export interface TimeWeighted {
  /** The chained return: Π(1 + r_t) − 1. */
  total: number;
  /** Each counted day's return, in order. */
  returns: number[];
}

/**
 * Time-weighted return: each day grows by (V_t + out_t) ÷ (V_{t−1} + in_t), and the days are
 * chained. Buys count from the start of the day and sales at its end, so money moving in or out
 * never reads as a gain or a loss. Days with nothing held and no money coming in are left out.
 */
export function timeWeightedReturn(days: readonly ValuedDay[]): Q<TimeWeighted> {
  if (days.length === 0) return fail("empty");
  if (days.some((d) => !allFinite([d.value, d.inflow, d.outflow]) || d.value < 0 || d.inflow < 0 || d.outflow < 0)) return fail("invalid_input");
  const returns: number[] = [];
  let g = 1;
  let prev = 0;
  for (const d of days) {
    const base = prev + d.inflow;
    if (base > 0) {
      const r = (d.value + d.outflow) / base - 1;
      returns.push(r);
      g *= 1 + r;
    } else if (d.value > 0 || d.outflow > 0) return fail("invalid_input"); // value from nothing: the record is inconsistent
    prev = d.value;
  }
  return returns.length ? ok({ total: g - 1, returns }) : fail("empty");
}
