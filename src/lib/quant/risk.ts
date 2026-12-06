// Risk and risk-adjusted return. Inputs are periodic simple returns (0.01 = +1 %) or value
// series, oldest first. Annual figures scale by the periods in a year (252 for stocks, 365 for
// crypto). Rates are fractions: a 4 % risk-free rate is 0.04 a year.
import { normInv, normPdf } from "./normal";
import { allFinite, fail, must, ok, type Q } from "./result";
import { covariance, mean, quantile, stdev, variance } from "./stats";

export interface Annualize {
  periodsPerYear: number;
  /** Annual risk-free rate as a fraction; per period it's rate ÷ periods per year. Default 0. */
  riskFree?: number;
}

function checkReturns(rs: readonly number[], min = 2): Q<true> {
  if (rs.length === 0) return fail("empty");
  if (!allFinite(rs) || rs.some((r) => r < -1)) return fail("invalid_input");
  if (rs.length < min) return fail("too_short");
  return ok(true);
}

/** Sample standard deviation of returns × √(periods per year). */
export function annualizedVolatility(rs: readonly number[], periodsPerYear: number): Q<number> {
  const c = checkReturns(rs);
  if (!c.ok) return c;
  if (!(periodsPerYear > 0)) return fail("invalid_input");
  const sd = stdev(rs);
  return sd.ok ? ok(sd.value * Math.sqrt(periodsPerYear)) : sd;
}

/** Sharpe ratio: mean excess return ÷ its standard deviation, × √(periods per year). */
export function sharpe(rs: readonly number[], a: Annualize): Q<number> {
  const c = checkReturns(rs);
  if (!c.ok) return c;
  if (!(a.periodsPerYear > 0)) return fail("invalid_input");
  const rf = (a.riskFree ?? 0) / a.periodsPerYear;
  const excess = rs.map((r) => r - rf);
  const sd = stdev(excess);
  if (!sd.ok) return sd;
  if (sd.value === 0) return fail("zero_variance");
  return ok((must(mean(excess)) / sd.value) * Math.sqrt(a.periodsPerYear));
}

/**
 * Downside deviation below a per-period target: √(Σ min(0, r − target)² ÷ n), counting every
 * observation in n (Sortino & Price, 1994).
 */
export function downsideDeviation(rs: readonly number[], target = 0): Q<number> {
  const c = checkReturns(rs, 1);
  if (!c.ok) return c;
  const ss = rs.reduce((acc, r) => acc + Math.min(0, r - target) ** 2, 0);
  if (ss === 0) return fail("no_downside");
  return ok(Math.sqrt(ss / rs.length));
}

/** Sortino ratio: (mean return − risk-free per period) ÷ downside deviation below it, × √P. */
export function sortino(rs: readonly number[], a: Annualize): Q<number> {
  const c = checkReturns(rs);
  if (!c.ok) return c;
  if (!(a.periodsPerYear > 0)) return fail("invalid_input");
  const rf = (a.riskFree ?? 0) / a.periodsPerYear;
  const dd = downsideDeviation(rs, rf);
  if (!dd.ok) return dd;
  const m = must(mean(rs));
  return ok(((m - rf) / dd.value) * Math.sqrt(a.periodsPerYear));
}

export interface Drawdown {
  /** The largest fall from a previous peak, as a positive fraction (0.25 = 25 % below the peak). */
  depth: number;
  peak: number; // index of the peak before it
  trough: number; // index of its lowest point
  /** First index back at or above the peak; null if it hasn't recovered by the end. */
  recovery: number | null;
  /** Periods from the peak to the recovery, or to the last value if it hasn't recovered. */
  length: number;
}

/** The deepest peak-to-trough fall of a value series (prices, or an equity curve). */
export function maxDrawdown(values: readonly number[]): Q<Drawdown> {
  if (values.length === 0) return fail("empty");
  if (!allFinite(values) || values.some((v) => v <= 0)) return fail("invalid_input");
  if (values.length < 2) return fail("too_short");
  let runPeak = 0;
  let best: Drawdown = { depth: 0, peak: 0, trough: 0, recovery: 0, length: 0 };
  for (let i = 1; i < values.length; i++) {
    if (values[i] > values[runPeak]) runPeak = i;
    const dd = 1 - values[i] / values[runPeak];
    if (dd > best.depth) best = { depth: dd, peak: runPeak, trough: i, recovery: null, length: 0 };
  }
  if (best.depth === 0) return ok(best);
  let recovery: number | null = null;
  for (let i = best.trough + 1; i < values.length; i++) {
    if (values[i] >= values[best.peak]) {
      recovery = i;
      break;
    }
  }
  return ok({ ...best, recovery, length: (recovery ?? values.length - 1) - best.peak });
}

/** Each value's distance below its running peak (0 at a new high, −0.1 when 10 % below). */
export function drawdownSeries(values: readonly number[]): Q<number[]> {
  if (values.length === 0) return fail("empty");
  if (!allFinite(values) || values.some((v) => v <= 0)) return fail("invalid_input");
  let peak = values[0];
  return ok(
    values.map((v) => {
      peak = Math.max(peak, v);
      return v / peak - 1;
    }),
  );
}

/** Beta of an asset against a benchmark: cov(asset, benchmark) ÷ var(benchmark), same periods. */
export function beta(asset: readonly number[], benchmark: readonly number[]): Q<number> {
  if (asset.length !== benchmark.length) return fail("length_mismatch");
  const cov = covariance(asset, benchmark);
  if (!cov.ok) return cov;
  const v = variance(benchmark);
  if (!v.ok) return v;
  if (v.value === 0) return fail("zero_variance");
  return ok(cov.value / v.value);
}

function checkMatrix(series: readonly (readonly number[])[]): Q<true> {
  if (series.length === 0) return fail("empty");
  const n = series[0].length;
  if (series.some((s) => s.length !== n)) return fail("length_mismatch");
  if (n < 2) return fail("too_short");
  if (!series.every(allFinite)) return fail("invalid_input");
  return ok(true);
}

/** Sample covariance of every pair of series (all the same length, aligned by period). */
export function covarianceMatrix(series: readonly (readonly number[])[]): Q<number[][]> {
  const c = checkMatrix(series);
  if (!c.ok) return c;
  return ok(series.map((a) => series.map((b) => must(covariance(a, b)))));
}

/**
 * Pearson correlation of every pair. A series that doesn't move has no correlation with
 * anything: its row and column are null (the rest of the matrix still stands).
 */
export function correlationMatrix(series: readonly (readonly number[])[]): Q<(number | null)[][]> {
  const cov = covarianceMatrix(series);
  if (!cov.ok) return cov;
  const sd = cov.value.map((row, i) => Math.sqrt(row[i]));
  return ok(cov.value.map((row, i) => row.map((c, j) => (sd[i] > 0 && sd[j] > 0 ? Math.max(-1, Math.min(1, c / (sd[i] * sd[j]))) : null))));
}

function checkConfidence(c: number): boolean {
  return c > 0.5 && c < 1;
}

/**
 * Historical value at risk: the loss not exceeded on `confidence` of the past periods, as a
 * positive fraction (0.03 = a 3 % loss). It's −quantile(returns, 1 − confidence). Needs at
 * least 1 ÷ (1 − confidence) observations (20 at 95 %) to reach the tail.
 */
export function historicalVaR(rs: readonly number[], confidence = 0.95): Q<number> {
  const c = checkReturns(rs, 1);
  if (!c.ok) return c;
  if (!checkConfidence(confidence)) return fail("invalid_input");
  if (rs.length < Math.ceil(1 / (1 - confidence) - 1e-9)) return fail("too_short");
  const q = quantile(rs, 1 - confidence);
  return q.ok ? ok(-q.value) : q;
}

/** Historical expected shortfall (CVaR): the average loss of the periods at or beyond the VaR. */
export function historicalCVaR(rs: readonly number[], confidence = 0.95): Q<number> {
  const v = historicalVaR(rs, confidence);
  if (!v.ok) return v;
  const tail = rs.filter((r) => r <= -v.value);
  return ok(-(tail.reduce((a, b) => a + b, 0) / tail.length));
}

/**
 * Parametric (normal) VaR over `horizon` periods: −(μh + z σ√h), z = N⁻¹(1 − confidence),
 * with μ and σ the sample mean and standard deviation of the returns.
 */
export function parametricVaR(rs: readonly number[], confidence = 0.95, horizon = 1): Q<number> {
  const c = checkReturns(rs);
  if (!c.ok) return c;
  if (!checkConfidence(confidence) || !(horizon > 0)) return fail("invalid_input");
  const m = must(mean(rs));
  const sd = must(stdev(rs));
  if (sd === 0) return fail("zero_variance");
  const z = normInv(1 - confidence)!;
  return ok(-(m * horizon + z * sd * Math.sqrt(horizon)));
}

/** Parametric (normal) expected shortfall: −(μh − σ√h · φ(z) ÷ (1 − confidence)), z = N⁻¹(confidence). */
export function parametricCVaR(rs: readonly number[], confidence = 0.95, horizon = 1): Q<number> {
  const v = parametricVaR(rs, confidence, horizon);
  if (!v.ok) return v;
  const m = must(mean(rs));
  const sd = must(stdev(rs));
  const z = normInv(confidence)!;
  return ok(-(m * horizon - (sd * Math.sqrt(horizon) * normPdf(z)) / (1 - confidence)));
}
