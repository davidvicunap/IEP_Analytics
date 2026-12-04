// Descriptive statistics. Sample statistics divide by n − 1 (an estimate from a sample of
// returns); population ones by n (a description of the values at hand).
import { allFinite, fail, ok, type Q } from "./result";

export type Spread = "sample" | "population";

const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);

function check(xs: readonly number[], min: number): Q<true> {
  if (xs.length === 0) return fail("empty");
  if (!allFinite(xs)) return fail("invalid_input");
  if (xs.length < min) return fail("too_short");
  return ok(true);
}

export function mean(xs: readonly number[]): Q<number> {
  const c = check(xs, 1);
  return c.ok ? ok(sum(xs) / xs.length) : c;
}

export function variance(xs: readonly number[], spread: Spread = "sample"): Q<number> {
  const c = check(xs, spread === "sample" ? 2 : 1);
  if (!c.ok) return c;
  const m = sum(xs) / xs.length;
  const ss = xs.reduce((a, x) => a + (x - m) ** 2, 0);
  return ok(ss / (spread === "sample" ? xs.length - 1 : xs.length));
}

export function stdev(xs: readonly number[], spread: Spread = "sample"): Q<number> {
  const v = variance(xs, spread);
  return v.ok ? ok(Math.sqrt(v.value)) : v;
}

export function covariance(a: readonly number[], b: readonly number[], spread: Spread = "sample"): Q<number> {
  if (a.length !== b.length) return fail("length_mismatch");
  const c = check(a, spread === "sample" ? 2 : 1);
  if (!c.ok) return c;
  if (!allFinite(b)) return fail("invalid_input");
  const ma = sum(a) / a.length;
  const mb = sum(b) / b.length;
  let s = 0;
  for (let i = 0; i < a.length; i++) s += (a[i] - ma) * (b[i] - mb);
  return ok(s / (spread === "sample" ? a.length - 1 : a.length));
}

/** Pearson correlation, from −1 to 1. */
export function correlation(a: readonly number[], b: readonly number[]): Q<number> {
  const cov = covariance(a, b);
  if (!cov.ok) return cov;
  const sa = stdev(a);
  const sb = stdev(b);
  if (!sa.ok || !sb.ok) return fail("invalid_input");
  if (sa.value === 0 || sb.value === 0) return fail("zero_variance");
  return ok(Math.max(-1, Math.min(1, cov.value / (sa.value * sb.value))));
}

/**
 * The p-quantile with linear interpolation between order statistics (Hyndman & Fan type 7,
 * the same as Excel's PERCENTILE.INC and Python's statistics.quantiles(method="inclusive")).
 */
export function quantile(xs: readonly number[], p: number): Q<number> {
  const c = check(xs, 1);
  if (!c.ok) return c;
  if (!(p >= 0 && p <= 1)) return fail("invalid_input");
  const s = [...xs].sort((x, y) => x - y);
  const h = (s.length - 1) * p;
  const lo = Math.floor(h);
  const hi = Math.min(lo + 1, s.length - 1);
  return ok(s[lo] + (h - lo) * (s[hi] - s[lo]));
}

export const median = (xs: readonly number[]): Q<number> => quantile(xs, 0.5);
