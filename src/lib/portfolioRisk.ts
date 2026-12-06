// Portfolio risk, pure and tested: how much your holdings move, together and against the market,
// from their stored daily closes. The figures use the days every holding has a close on, inside
// the chosen look-back; each holding keeps the weight it has at the last close (your shares) or an
// equal one (a followed list tried as a portfolio). The maths is lib/quant; this file lines the
// series up, says which days and holdings a figure rests on, and why a figure is missing.
// I/O: portfolioRiskData.ts. Page: /portfolio.
import { CRYPTO_YEAR, yearOf } from "./crypto";
import { closeOn } from "./dashboard";
import {
  annualizedVolatility,
  beta,
  bootstrapGrowth,
  correlationMatrix,
  covarianceMatrix,
  growthOf,
  historicalCVaR,
  historicalVaR,
  horizonReturns,
  maxDrawdown,
  parametricCVaR,
  parametricVaR,
  portfolioReturns,
  riskShares,
  timeWeightedReturn,
  fail,
  ok,
  type Bootstrap,
  type Q,
  type ValuedDay,
} from "./quant";
import type { Split } from "./splits";
import { book, type Trade } from "./trades";

export const LOOKBACKS = [1, 3, 5] as const;
export type Lookback = (typeof LOOKBACKS)[number];
export const isLookback = (n: number): n is Lookback => (LOOKBACKS as readonly number[]).includes(n);
export type RiskBasis = "holdings" | "followed";

/** Daily returns a report needs (about three months). */
export const MIN_RETURNS = 60;
/** A history that starts this many days after the look-back's first day counts as short. */
export const SHORT_GRACE_DAYS = 10;
export const CONFIDENCE = 0.95;
/** The market the betas are measured against; the time-weighted return is also set against these. */
export const MARKET = "SPY";
export const COMPARE = ["SPY", "QQQ"] as const;
export const MONTE_CARLO = { paths: 5000, horizon: 252, every: 21, losses: [0, 0.1, 0.2, 0.3], seed: 1 } as const;
/** Holdings drawn in the correlation heat map (the table lists them all). */
export const HEAT_MAP_MAX = 10;

export type Close = { time: string; close: number };

export interface RiskHolding {
  symbol: string;
  weight: number;
  /** Your shares now (in today's terms, after splits) and their value at the last close; null for an equal-weight list. */
  shares: number | null;
  value: number | null;
  volatility: number | null;
  beta: number | null;
  /** Its share of the portfolio's variance (they add up to 1). */
  riskShare: number | null;
  /** Its first stored close. */
  since: string;
  /** Its history starts after the look-back's first day: every figure is cut to the days it has. */
  short: boolean;
}

export interface Loss {
  /** As positive fractions of the portfolio's value: 0.03 is a 3 % loss. */
  var: number;
  cvar: number;
}

export interface TimeWeightedResult {
  from: string;
  to: string;
  portfolio: number;
  /** A yearly rate once the span is a year or more. */
  annualized: number | null;
  /** The funds' price change over the same days (null: no close for one of the days). */
  compare: { symbol: string; ret: number | null; annualized: number | null }[];
}

export interface RiskReport {
  basis: RiskBasis;
  years: Lookback;
  /** The days the figures use: from the first day every holding has a close on, inside the look-back. */
  window: { from: string; to: string; returns: number; requestedFrom: string };
  /** What the holdings are worth at the last close (null for an equal-weight list). */
  value: number | null;
  /** Largest weight first. */
  holdings: RiskHolding[];
  /** Holdings without a stored history, left out of every figure (the data layer says why). */
  leftOut: { symbol: string; reason: string }[];
  volatility: Q<number>;
  beta: Q<number>;
  drawdown: Q<{ depth: number; peak: string; trough: string; recovery: string | null }>;
  losses: { horizon: 1 | 10; historical: Q<Loss>; parametric: Q<Loss> }[];
  /** Largest weights first; null with one holding. */
  correlation: { symbols: string[]; matrix: (number | null)[][] } | null;
  monteCarlo: Q<Bootstrap>;
  /** Your record's time-weighted return over the look-back (or since your first trade); null for an equal-weight list. */
  timeWeighted: Q<TimeWeightedResult> | null;
  /** Daily returns in a year and in a month: 365 and 30 when every holding is a coin (they trade every day), 252 and 21 otherwise. */
  calendar: { year: number; month: number };
}

export type RiskAnswer =
  | { kind: "report"; report: RiskReport }
  /** Nothing to analyse: no holdings (or nothing followed), or none with a stored history. */
  | { kind: "none"; why: "empty" | "no_prices"; leftOut: RiskReport["leftOut"] }
  /** The holdings share fewer than MIN_RETURNS days: the newest history is named. */
  | { kind: "too_short"; returns: number; newest: { symbol: string; since: string } | null; leftOut: RiskReport["leftOut"] };

export interface RiskInput {
  basis: RiskBasis;
  years: Lookback;
  /** What to analyse: your open positions (shares now, after splits) or a list at equal weights (shares null). */
  positions: { symbol: string; shares: number | null }[];
  /** Daily closes in today's terms (split-adjusted), oldest first, for the positions, the funds and anything traded. */
  series: ReadonlyMap<string, readonly Close[]>;
  leftOut?: RiskReport["leftOut"];
  /** Your record, for the time-weighted return. */
  record?: { trades: readonly Trade[]; splits: readonly Split[] };
}

const DAY_MS = 86_400_000;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY_MS);
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

/** The same calendar day `years` earlier (29 February falls back to the 28th). */
export function yearsBefore(day: string, years: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const t = new Date(Date.UTC(y - years, m - 1, d));
  if (t.getUTCMonth() !== m - 1) t.setUTCDate(0);
  return t.toISOString().slice(0, 10);
}

const both = <A, B, C>(a: Q<A>, b: Q<B>, f: (a: A, b: B) => C): Q<C> => (!a.ok ? a : !b.ok ? b : ok(f(a.value, b.value)));
const valueOf = <T>(q: Q<T>): T | null => (q.ok ? q.value : null);

function returnsOf(closes: readonly number[]): number[] {
  const out: number[] = [];
  for (let i = 1; i < closes.length; i++) out.push(closes[i] / closes[i - 1] - 1);
  return out;
}

export function buildRisk(input: RiskInput): RiskAnswer {
  const leftOut = [...(input.leftOut ?? [])];
  const unique = [...new Map(input.positions.filter((p) => p.shares === null || p.shares > 0).map((p) => [p.symbol, p])).values()];
  if (unique.length === 0) return { kind: "none", why: "empty", leftOut };
  const priced = unique.filter((p) => {
    const s = input.series.get(p.symbol);
    if (s && s.length > 1) return true;
    if (!leftOut.some((l) => l.symbol === p.symbol)) leftOut.push({ symbol: p.symbol, reason: "no_history" });
    return false;
  });
  if (priced.length === 0) return { kind: "none", why: "no_prices", leftOut };

  // The days every holding has a close on.
  const maps = priced.map((p) => new Map(input.series.get(p.symbol)!.map((d) => [d.time, d.close])));
  const firstDays = priced.map((p) => input.series.get(p.symbol)![0].time);
  const common = input.series.get(priced[0].symbol)!.map((d) => d.time).filter((t) => maps.every((m) => m.has(t)));
  const newestIdx = firstDays.reduce((best, d, i) => (d > firstDays[best] ? i : best), 0);
  const newest = { symbol: priced[newestIdx].symbol, since: firstDays[newestIdx] };
  if (common.length < 2) return { kind: "too_short", returns: 0, newest, leftOut };
  const last = common[common.length - 1];
  const requestedFrom = yearsBefore(last, input.years);
  const days = common.filter((t) => t >= requestedFrom);
  if (days.length - 1 < MIN_RETURNS) return { kind: "too_short", returns: Math.max(0, days.length - 1), newest, leftOut };

  const year = yearOf(priced.map((p) => p.symbol));
  const month = year === CRYPTO_YEAR ? 30 : 21;
  const closes = maps.map((m) => days.map((t) => m.get(t)!));
  const R = closes.map(returnsOf);
  const lastClose = closes.map((c) => c[c.length - 1]);
  const values = priced.map((p, i) => (p.shares === null ? null : p.shares * lastClose[i]));
  const total = values.every((v) => v !== null) ? values.reduce((s, v) => s + v!, 0) : null;
  const weights = total !== null && total > 0 ? values.map((v) => v! / total) : priced.map(() => 1 / priced.length);

  const rp = portfolioReturns(weights, R);
  // The market's returns on the same days (its close on a day it lacks is the one before). Coins
  // are set against it on the market's own days: a coin's weekend counts in its Friday-to-Monday
  // move, not against two days the market was shut.
  const marketSeries = input.series.get(MARKET);
  const marketClose = marketSeries && marketSeries.length ? closeOn(marketSeries) : null;
  const marketDays = year === CRYPTO_YEAR && marketSeries ? new Set(marketSeries.map((d) => d.time)) : null;
  const betaDays = marketDays ? days.filter((t) => marketDays.has(t)) : days;
  const betaR = betaDays === days ? R : maps.map((m) => returnsOf(betaDays.map((t) => m.get(t)!)));
  const betaRp = betaDays === days ? rp : portfolioReturns(weights, betaR);
  const marketCloses = marketClose && betaDays.length > 1 ? betaDays.map((t) => marketClose(t)) : null;
  const rm: Q<number[]> = marketCloses && marketCloses.every((c): c is number => c !== null && c > 0) ? ok(returnsOf(marketCloses)) : fail("missing_price");

  const cov = covarianceMatrix(R);
  const shares = cov.ok ? riskShares(weights, cov.value) : cov;
  const holdings: RiskHolding[] = priced
    .map((p, i) => ({
      symbol: p.symbol,
      weight: weights[i],
      shares: p.shares,
      value: values[i],
      volatility: valueOf(annualizedVolatility(R[i], year)),
      beta: rm.ok ? valueOf(beta(betaR[i], rm.value)) : null,
      riskShare: shares.ok ? shares.value[i] : null,
      since: firstDays[i],
      short: firstDays[i] > addDays(requestedFrom, SHORT_GRACE_DAYS),
    }))
    .sort((a, b) => b.weight - a.weight || a.symbol.localeCompare(b.symbol));

  const order = holdings.map((h) => priced.findIndex((p) => p.symbol === h.symbol));
  const corr = priced.length > 1 ? correlationMatrix(order.map((i) => R[i])) : null;

  const report: RiskReport = {
    basis: input.basis,
    years: input.years,
    window: { from: days[0], to: last, returns: days.length - 1, requestedFrom },
    value: total,
    holdings,
    leftOut,
    volatility: rp.ok ? annualizedVolatility(rp.value, year) : rp,
    beta: !betaRp.ok ? betaRp : !rm.ok ? rm : beta(betaRp.value, rm.value),
    drawdown: rp.ok ? drawdownOf(rp.value, days) : rp,
    losses: ([1, 10] as const).map((h) => ({ horizon: h, ...lossesOf(rp, h) })),
    correlation: corr && corr.ok ? { symbols: holdings.map((h) => h.symbol), matrix: corr.value } : null,
    monteCarlo: rp.ok ? bootstrapGrowth(rp.value, { ...MONTE_CARLO, horizon: 12 * month, every: month }) : rp,
    timeWeighted: input.basis === "holdings" && input.record ? timeWeighted(input.record, input.series, requestedFrom, last) : null,
    calendar: { year, month },
  };
  return { kind: "report", report };
}

function drawdownOf(rp: readonly number[], days: readonly string[]): RiskReport["drawdown"] {
  const d = maxDrawdown(growthOf(rp));
  if (!d.ok) return d;
  const { depth, peak, trough, recovery } = d.value;
  return ok({ depth, peak: days[peak], trough: days[trough], recovery: recovery === null ? null : days[recovery] });
}

function lossesOf(rp: Q<number[]>, h: 1 | 10): { historical: Q<Loss>; parametric: Q<Loss> } {
  if (!rp.ok) return { historical: rp, parametric: rp };
  const rs = h === 1 ? ok(rp.value) : horizonReturns(rp.value, h);
  const historical = rs.ok ? both(historicalVaR(rs.value, CONFIDENCE), historicalCVaR(rs.value, CONFIDENCE), (v, c) => ({ var: v, cvar: c })) : rs;
  const parametric = both(parametricVaR(rp.value, CONFIDENCE, h), parametricCVaR(rp.value, CONFIDENCE, h), (v, c) => ({ var: v, cvar: c }));
  return { historical, parametric };
}

/** How many shares a trade is in today's terms: splits after its day multiply them. */
function adjustedShares(t: Trade, splits: readonly Split[]): number {
  return splits.filter((s) => s.symbol === t.symbol && s.date > t.date).reduce((n, s) => n * s.ratio, t.shares);
}

/**
 * Your record's time-weighted return from the look-back's start (or your first trade, if later)
 * to the last close, valued every market day (SPY's calendar) at the stored closes. A trade on a
 * day the market was shut counts on the next market day.
 */
export function timeWeighted(record: NonNullable<RiskInput["record"]>, series: RiskInput["series"], requestedFrom: string, to: string): Q<TimeWeightedResult> {
  const trades = [...record.trades].filter((t) => t.date <= to).sort((a, b) => a.date.localeCompare(b.date) || (a.side === b.side ? 0 : a.side === "buy" ? -1 : 1));
  if (trades.length === 0) return fail("empty");
  if (book([...trades], [...record.splits]).oversold.length > 0) return fail("invalid_input");
  const market = series.get(MARKET);
  const calendar = (market && market.length ? market.map((d) => d.time) : [...new Set([...series.values()].flatMap((s) => s.map((d) => d.time)))].sort()).filter((t) => t <= to);
  const from = trades[0].date > requestedFrom ? trades[0].date : requestedFrom;
  const i0 = calendar.findIndex((t) => t >= from);
  if (i0 === -1) return fail("too_short");

  const held = new Map<string, number>();
  const closers = new Map<string, (d: string) => number | null>();
  const closeOf = (symbol: string, day: string) => {
    let f = closers.get(symbol);
    if (!f) {
      const s = series.get(symbol);
      f = s && s.length ? closeOn(s) : () => null;
      closers.set(symbol, f);
    }
    return f(day);
  };
  const valueAt = (day: string): number | null => {
    let v = 0;
    for (const [symbol, n] of held) {
      if (n <= 1e-9) continue;
      const c = closeOf(symbol, day);
      if (c === null) return null;
      v += n * c;
    }
    return v;
  };

  let k = 0;
  const apply = (until: string, flows?: { inflow: number; outflow: number }) => {
    while (k < trades.length && trades[k].date <= until) {
      const t = trades[k++];
      const n = adjustedShares(t, record.splits);
      held.set(t.symbol, (held.get(t.symbol) ?? 0) + (t.side === "buy" ? n : -n));
      if (flows) {
        // A sale's fees can exceed what it brings in (a sale at $0): the difference is money put in.
        const cash = t.side === "buy" ? -(t.shares * t.price + t.fees) : t.shares * t.price - t.fees;
        if (cash < 0) flows.inflow -= cash;
        else flows.outflow += cash;
      }
    }
  };

  const valued: ValuedDay[] = [];
  // What you already held when the look-back starts counts as money put in at the day before's close.
  const base = i0 > 0 ? calendar[i0 - 1] : calendar[i0];
  if (i0 > 0) {
    apply(base);
    const v = valueAt(base);
    if (v === null) return fail("missing_price");
    if (v > 0) valued.push({ value: v, inflow: v, outflow: 0 });
  }
  for (let i = i0; i < calendar.length; i++) {
    const flows = { inflow: 0, outflow: 0 };
    apply(calendar[i], flows);
    const v = valueAt(calendar[i]);
    if (v === null) return fail("missing_price");
    valued.push({ value: v, ...flows });
  }
  const twr = timeWeightedReturn(valued);
  if (!twr.ok) return twr;
  const span = daysBetween(base, to) / 365.25;
  const yearly = (r: number) => (span >= 1 ? Math.pow(1 + r, 1 / span) - 1 : null);
  const compare = COMPARE.map((symbol) => {
    const a = closeOf(symbol, base);
    const b = closeOf(symbol, to);
    const ret = a !== null && b !== null && a > 0 ? b / a - 1 : null;
    return { symbol, ret, annualized: ret === null ? null : yearly(ret) };
  });
  return ok({ from: calendar[i0], to, portfolio: twr.value.total, annualized: yearly(twr.value.total), compare });
}
