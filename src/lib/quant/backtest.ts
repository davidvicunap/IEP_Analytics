// Backtests of simple rules on daily bars, and walk-forward tests of their settings. Pure: no I/O.
//
// Timing: a rule decides at the close of day t, with data up to that close, and trades at the open
// of the company's next day with a bar (t + 1 for most). The rule sees the market only through a
// View that answers for today and earlier: asking for a later day throws, and the backtest fails
// with "look_ahead" (backtest.test.ts has the canary).
//
// Money: fractional shares; every fill pays slippage (bps against you on the open) and a commission
// (a fixed amount plus bps of the traded value). Positions are valued at their last close. Price
// returns only: dividends aren't in the data.
import { sma, rsi } from "./indicators";
import { cagr, simpleReturns, yearsBetween } from "./returns";
import { fail, ok, type Q } from "./result";
import { maxDrawdown, sharpe, sortino, type Drawdown } from "./risk";
import { mean } from "./stats";

/** Daily bars for a set of companies on one calendar. */
export interface Market {
  /** Trading days, oldest first (YYYY-MM-DD). */
  dates: string[];
  symbols: string[];
  /** [company][day]: open and close; null on a day the company has no bar. */
  open: (number | null)[][];
  close: (number | null)[][];
}

export type Rule =
  /** Hold while the fast simple average of closes is above the slow one. */
  | { kind: "ma"; fast: number; slow: number }
  /** Buy when RSI falls below `below`; sell when it rises above `above`. */
  | { kind: "rsi"; period: number; below: number; above: number }
  /** Buy when the close beats the highest of the `entry` closes before it; sell below the lowest of `exit`. */
  | { kind: "breakout"; entry: number; exit: number }
  /** Every `every` days, hold the `top` companies with the best return over `lookback` days, equal weights. */
  | { kind: "momentum"; lookback: number; top: number; every: number };

export interface Costs {
  /** Commission per trade, in dollars. */
  fixed: number;
  /** Commission in basis points of the traded value. */
  bps: number;
  /** Slippage in basis points: buys fill this much above the open, sells this much below. */
  slippageBps: number;
}

export interface Exits {
  /** Sell at the next open once a close is this fraction below the average fill (0.1 = 10 %). */
  stopLoss: number | null;
  /** Sell at the next open once a close is this fraction above it. */
  takeProfit: number | null;
}

export interface RunOptions {
  capital: number;
  costs: Costs;
  exits: Exits;
  /** First day: the money is in cash at its close, and its decisions trade the next morning. */
  from: number;
  /** Last day: positions still open are valued at its close. */
  to: number;
}

export type TripReason = "signal" | "stop" | "target" | "rebalance";

/** One position from the first buy to the sale that empties it. */
export interface Trip {
  symbol: string;
  entryDate: string;
  /** The first fill, after slippage. */
  entryPrice: number;
  exitDate: string | null;
  exitPrice: number | null;
  /** Money out (buys and their commissions) and back (sales less commissions); an open trip is valued at the last close. */
  invested: number;
  pnl: number;
  ret: number;
  /** Why it was sold; null while it's still open at the end. */
  reason: TripReason | null;
}

export interface Run {
  dates: string[];
  /** The portfolio's value at each close, from `from` to `to`. */
  equity: number[];
  /** The share of it in companies at each close. */
  exposure: number[];
  trips: Trip[];
  /** Value bought and sold, at fill prices. */
  traded: number;
  /** Commissions paid. */
  fees: number;
}

/** A position change for one company: its target share of the portfolio. */
export interface Order {
  company: number;
  weight: number;
  reason: TripReason;
}

/** What a rule may know at the close of day `t`: that day and earlier, never later. */
export interface View {
  readonly t: number;
  readonly from: number;
  readonly companies: number;
  /** Whether the company has a bar today. */
  traded(c: number): boolean;
  /** The company's close `back` of its own trading days ago (0 = today's); null before its history. */
  close(c: number, back?: number): number | null;
  sma(c: number, n: number, back?: number): number | null;
  rsi(c: number, n: number, back?: number): number | null;
  /** The highest and lowest of the `n` closes before today's. */
  highest(c: number, n: number): number | null;
  lowest(c: number, n: number): number | null;
  /** Today's close ÷ the close `n` of its days ago − 1. */
  change(c: number, n: number): number | null;
  held(c: number): boolean;
}

/** A rule's decisions at one close: the companies whose position should change. */
export type Strategy = (v: View) => readonly Order[];

/** Thrown by a View asked for a day after today. */
export class LookAhead extends Error {
  constructor() {
    super("look-ahead");
  }
}

/** Under this share of the portfolio, a resize of a position already held isn't worth a trade. */
export const RESIZE_BAND = 0.01;
const TRADING_DAYS = 252;

// ---- Per-company history ------------------------------------------------------------------------

interface History {
  /** The company's own closes, oldest first. */
  closes: number[];
  /** For each calendar day, the index in `closes` of its last bar on or before it (−1 before any). */
  last: Int32Array;
  cache: Map<string, (number | null)[]>;
}

// A walk-forward test runs the same market dozens of times: its histories and indicators are
// built once. A market's closes must not change after its first run.
const built = new WeakMap<Market, History[]>();

function histories(m: Market): History[] {
  let h = built.get(m);
  if (!h) built.set(m, (h = buildHistories(m)));
  return h;
}

function buildHistories(m: Market): History[] {
  return m.close.map((row) => {
    const closes: number[] = [];
    const last = new Int32Array(m.dates.length);
    for (let t = 0; t < m.dates.length; t++) {
      const c = row[t];
      if (c !== null && c > 0) closes.push(c);
      last[t] = closes.length - 1;
    }
    return { closes, last, cache: new Map() };
  });
}

/**
 * The highest (`sign` 1) or lowest (−1) of the n values before each position; null without n of
 * them. A monotonic queue of candidates keeps it linear in the length.
 */
export function priorExtreme(xs: readonly number[], n: number, sign: 1 | -1): (number | null)[] {
  const out: (number | null)[] = new Array(xs.length).fill(null);
  if (!(n >= 1) || !Number.isInteger(n)) return out;
  const q: number[] = []; // indices, their values in decreasing order (× sign)
  let head = 0;
  for (let i = 0; i < xs.length; i++) {
    // The window for position i is [i − n, i − 1]: add i − 1, drop what fell out.
    if (i >= 1) {
      const j = i - 1;
      while (q.length > head && sign * xs[q[q.length - 1]] <= sign * xs[j]) q.pop();
      q.push(j);
    }
    while (q.length > head && q[head] < i - n) head++;
    if (i >= n) out[i] = xs[q[head]];
  }
  return out;
}

function makeView(m: Market, h: History[], held: (c: number) => boolean, from: number) {
  let t = 0;
  // Every lookup goes through `at`: the company's own index for today, minus `back`, never ahead.
  const at = (c: number, back: number) => {
    if (back < 0 || !Number.isInteger(back)) throw new LookAhead();
    const k = h[c].last[t] - back;
    return k >= 0 ? k : -1;
  };
  const series = (c: number, key: string, build: (xs: number[]) => (number | null)[]) => {
    let s = h[c].cache.get(key);
    if (!s) h[c].cache.set(key, (s = build(h[c].closes)));
    return s;
  };
  const view: View = {
    get t() {
      return t;
    },
    from,
    companies: m.symbols.length,
    traded: (c) => {
      const v = m.close[c][t];
      return v !== null && v > 0 && m.open[c][t] !== null;
    },
    close: (c, back = 0) => {
      const k = at(c, back);
      return k >= 0 ? h[c].closes[k] : null;
    },
    sma: (c, n, back = 0) => {
      const k = at(c, back);
      return k >= 0 ? series(c, `sma${n}`, (xs) => sma(xs, n))[k] : null;
    },
    rsi: (c, n, back = 0) => {
      const k = at(c, back);
      return k >= 0 ? series(c, `rsi${n}`, (xs) => rsi(xs, n))[k] : null;
    },
    highest: (c, n) => {
      const k = at(c, 0);
      return k >= 0 ? series(c, `hi${n}`, (xs) => priorExtreme(xs, n, 1))[k] : null;
    },
    lowest: (c, n) => {
      const k = at(c, 0);
      return k >= 0 ? series(c, `lo${n}`, (xs) => priorExtreme(xs, n, -1))[k] : null;
    },
    change: (c, n) => {
      const k = at(c, 0);
      const j = at(c, n);
      return k >= 0 && j >= 0 && k - j === n ? h[c].closes[k] / h[c].closes[j] - 1 : null;
    },
    held,
  };
  return { view, setDay: (d: number) => (t = d) };
}

// ---- The rules ------------------------------------------------------------------------------------

/** The rule's decisions as a Strategy. Stops and targets are the engine's (they apply to every rule). */
export function strategyOf(rule: Rule): Strategy {
  if (rule.kind === "momentum") {
    return (v) => {
      if ((v.t - v.from) % rule.every !== 0) return [];
      const ranked: { c: number; r: number }[] = [];
      for (let c = 0; c < v.companies; c++) {
        if (!v.traded(c)) continue;
        const r = v.change(c, rule.lookback);
        if (r !== null) ranked.push({ c, r });
      }
      // Best return first; equal returns keep the companies' order, so a run is repeatable.
      ranked.sort((a, b) => b.r - a.r || a.c - b.c);
      const top = new Set(ranked.slice(0, rule.top).map((x) => x.c));
      const out: Order[] = [];
      const w = top.size ? 1 / top.size : 0;
      for (let c = 0; c < v.companies; c++) {
        if (top.has(c)) out.push({ company: c, weight: w, reason: "rebalance" });
        else if (v.held(c)) out.push({ company: c, weight: 0, reason: "rebalance" });
      }
      return out;
    };
  }
  const signal = (v: View, c: number): { enter: boolean; exit: boolean } | null => {
    if (rule.kind === "ma") {
      const f = v.sma(c, rule.fast);
      const s = v.sma(c, rule.slow);
      return f === null || s === null ? null : { enter: f > s, exit: f < s };
    }
    if (rule.kind === "rsi") {
      const r = v.rsi(c, rule.period);
      return r === null ? null : { enter: r < rule.below, exit: r > rule.above };
    }
    const close = v.close(c);
    const hi = v.highest(c, rule.entry);
    const lo = v.lowest(c, rule.exit);
    return close === null ? null : { enter: hi !== null && close > hi, exit: lo !== null && close < lo };
  };
  return (v) => {
    const out: Order[] = [];
    for (let c = 0; c < v.companies; c++) {
      if (!v.traded(c)) continue;
      const s = signal(v, c);
      if (!s) continue;
      if (v.held(c) && s.exit) out.push({ company: c, weight: 0, reason: "signal" });
      else if (!v.held(c) && s.enter) out.push({ company: c, weight: 1 / v.companies, reason: "signal" });
    }
    return out;
  };
}

/** Whether a rule's entry condition holds for a company today (used to re-arm it after a stop). */
function entryHolds(rule: Rule | null, v: View, c: number): boolean {
  if (!rule) return false;
  if (rule.kind === "ma") {
    const f = v.sma(c, rule.fast);
    const s = v.sma(c, rule.slow);
    return f !== null && s !== null && f > s;
  }
  if (rule.kind === "rsi") {
    const r = v.rsi(c, rule.period);
    return r !== null && r < rule.below;
  }
  if (rule.kind === "breakout") {
    const close = v.close(c);
    const hi = v.highest(c, rule.entry);
    return close !== null && hi !== null && close > hi;
  }
  return false;
}

// ---- The engine ---------------------------------------------------------------------------------

interface Position {
  shares: number;
  avg: number; // average fill price of the shares held
  trip: { entryDate: string; entryPrice: number; invested: number; returned: number };
}

/**
 * Runs `plan` over [from, to]. `plan(t)` is the rule deciding at the close of day t (a walk-forward
 * test changes it between windows); a Strategy can be given for tests of the engine itself.
 */
export function simulate(m: Market, plan: Rule | Strategy | ((t: number) => Rule), o: RunOptions): Q<Run> {
  const n = m.symbols.length;
  const days = m.dates.length;
  if (n === 0 || days === 0) return fail("empty");
  if (m.open.length !== n || m.close.length !== n || m.open.some((r) => r.length !== days) || m.close.some((r) => r.length !== days)) return fail("length_mismatch");
  if (!(o.capital > 0) || !Number.isInteger(o.from) || !Number.isInteger(o.to) || o.from < 0 || o.to >= days || o.to <= o.from) return fail("invalid_input");
  const { fixed, bps, slippageBps } = o.costs;
  if (![fixed, bps, slippageBps].every((x) => Number.isFinite(x) && x >= 0) || slippageBps >= 10_000) return fail("invalid_input");
  for (const x of [o.exits.stopLoss, o.exits.takeProfit]) if (x !== null && !(x > 0 && x < 10)) return fail("invalid_input");

  const custom: Strategy | null = typeof plan === "function" && isStrategy(plan) ? (plan as Strategy) : null;
  const ruleAt = (t: number): Rule | null => (custom ? null : typeof plan === "function" ? (plan as (t: number) => Rule)(t) : plan);
  const strategies = new Map<Rule, Strategy>();
  const strategyAt = (t: number): Strategy => {
    if (custom) return custom;
    const r = ruleAt(t)!;
    let s = strategies.get(r);
    if (!s) strategies.set(r, (s = strategyOf(r)));
    return s;
  };

  const h = histories(m);
  const pos: (Position | null)[] = new Array(n).fill(null);
  const blocked = new Array<boolean>(n).fill(false);
  const pending = new Map<number, Order>();
  const { view, setDay } = makeView(m, h, (c) => pos[c] !== null, o.from);
  let cash = o.capital;
  let traded = 0;
  let fees = 0;
  const slipBuy = 1 + slippageBps / 10_000;
  const slipSell = 1 - slippageBps / 10_000;
  const trips: Trip[] = [];
  const lastClose = (c: number, t: number) => {
    const k = h[c].last[t];
    return k >= 0 ? h[c].closes[k] : 0;
  };
  const fee = (value: number) => fixed + (bps / 10_000) * value;

  const sell = (c: number, shares: number, open: number, date: string, reason: TripReason) => {
    const p = pos[c]!;
    const price = open * slipSell;
    const value = shares * price;
    const f = fee(value);
    cash += value - f;
    traded += value;
    fees += f;
    p.trip.returned += value - f;
    p.shares -= shares;
    if (p.shares <= 1e-9) {
      const pnl = p.trip.returned - p.trip.invested;
      trips.push({ symbol: m.symbols[c], entryDate: p.trip.entryDate, entryPrice: p.trip.entryPrice, exitDate: date, exitPrice: price, invested: p.trip.invested, pnl, ret: pnl / p.trip.invested, reason });
      pos[c] = null;
    }
  };
  const buy = (c: number, value: number, open: number, date: string) => {
    // What the cash can pay for, commission included.
    const room = (cash - fixed) / (1 + bps / 10_000);
    const v = Math.min(value, room);
    if (!(v > 0)) return;
    const price = open * slipBuy;
    const shares = v / price;
    const f = fee(v);
    cash -= v + f;
    traded += v;
    fees += f;
    const p = pos[c];
    if (p) {
      p.avg = (p.avg * p.shares + price * shares) / (p.shares + shares);
      p.shares += shares;
      p.trip.invested += v + f;
    } else {
      pos[c] = { shares, avg: price, trip: { entryDate: date, entryPrice: price, invested: v + f, returned: 0 } };
    }
  };

  const dates: string[] = [];
  const equity: number[] = [];
  const exposure: number[] = [];
  try {
    for (let t = o.from; t <= o.to; t++) {
      // 1. The morning: yesterday's orders fill at today's open, sales first so their cash can buy.
      if (t > o.from && pending.size) {
        const ready = [...pending.values()].filter((x) => m.open[x.company][t] !== null && m.open[x.company][t]! > 0);
        let worth = cash;
        for (let c = 0; c < n; c++) if (pos[c]) worth += pos[c]!.shares * (m.open[c][t] ?? lastClose(c, t - 1));
        const moves = ready.map((x) => {
          const open = m.open[x.company][t]!;
          const now = pos[x.company] ? pos[x.company]!.shares * open : 0;
          return { x, open, delta: x.weight * worth - now };
        });
        for (const { x, open, delta } of moves) {
          const p = pos[x.company];
          if (!p || delta >= 0) continue;
          if (x.weight === 0) sell(x.company, p.shares, open, m.dates[t], x.reason);
          else if (-delta >= RESIZE_BAND * worth) sell(x.company, Math.min(p.shares, -delta / open), open, m.dates[t], x.reason);
        }
        for (const { x, open, delta } of moves) {
          if (delta <= 0 || x.weight === 0) continue;
          if (pos[x.company] && delta < RESIZE_BAND * worth) continue;
          buy(x.company, delta, open, m.dates[t]);
        }
        for (const { x } of moves) pending.delete(x.company);
      }

      // 2. The close: value what's held.
      let invested = 0;
      for (let c = 0; c < n; c++) if (pos[c]) invested += pos[c]!.shares * lastClose(c, t);
      const value = cash + invested;
      dates.push(m.dates[t]);
      equity.push(value);
      exposure.push(value > 0 ? invested / value : 0);
      if (t === o.to) break;

      // 3. After the close: stops and targets first, then the rule, for tomorrow's open.
      setDay(t);
      const rule = custom ? null : ruleAt(t);
      if (rule?.kind === "momentum" && (t - o.from) % rule.every === 0) blocked.fill(false);
      const orders = new Map<number, Order>();
      for (let c = 0; c < n; c++) {
        const p = pos[c];
        const close = m.close[c][t];
        if (!p || close === null) continue;
        if (o.exits.stopLoss !== null && close <= p.avg * (1 - o.exits.stopLoss)) orders.set(c, { company: c, weight: 0, reason: "stop" });
        else if (o.exits.takeProfit !== null && close >= p.avg * (1 + o.exits.takeProfit)) orders.set(c, { company: c, weight: 0, reason: "target" });
      }
      for (const x of strategyAt(t)(view)) {
        if (!Number.isInteger(x.company) || x.company < 0 || x.company >= n || !(x.weight >= 0 && x.weight <= 1)) return fail("invalid_input");
        if (orders.has(x.company)) continue; // a stop or target wins
        if (blocked[x.company] && x.weight > 0 && !pos[x.company]) continue;
        orders.set(x.company, x);
      }
      for (const [c, x] of orders) {
        // After a stop or a target, a rule waits for its signal to go away and come back.
        if (rule && (x.reason === "stop" || x.reason === "target")) blocked[c] = true;
        pending.set(c, x);
      }
      // A rule that stopped out re-arms once its entry condition has gone away.
      if (rule && rule.kind !== "momentum") for (let c = 0; c < n; c++) if (blocked[c] && !orders.has(c) && view.traded(c) && !entryHolds(rule, view, c)) blocked[c] = false;
    }
  } catch (e) {
    if (e instanceof LookAhead) return fail("look_ahead");
    throw e;
  }

  // Still open at the end: valued at the last close, without a sale.
  for (let c = 0; c < n; c++) {
    const p = pos[c];
    if (!p) continue;
    const worth = p.trip.returned + p.shares * lastClose(c, o.to);
    const pnl = worth - p.trip.invested;
    trips.push({ symbol: m.symbols[c], entryDate: p.trip.entryDate, entryPrice: p.trip.entryPrice, exitDate: null, exitPrice: null, invested: p.trip.invested, pnl, ret: pnl / p.trip.invested, reason: null });
  }
  trips.sort((a, b) => a.entryDate.localeCompare(b.entryDate) || a.symbol.localeCompare(b.symbol));
  return ok({ dates, equity, exposure, trips, traded, fees });
}

// A Strategy takes a View (an object); a schedule takes a day index. Both are one-argument functions,
// so a schedule is marked.
const SCHEDULE = Symbol("schedule");
function isStrategy(f: unknown): boolean {
  return typeof f === "function" && !(f as { [SCHEDULE]?: true })[SCHEDULE];
}
/** Marks `f` as a rule schedule (day index → rule) for `simulate`. */
export function schedule(f: (t: number) => Rule): (t: number) => Rule {
  return Object.assign((t: number) => f(t), { [SCHEDULE]: true as const });
}

// ---- What a run says ------------------------------------------------------------------------------

export interface Metrics {
  start: number;
  end: number;
  totalReturn: number;
  cagr: Q<number>;
  sharpe: Q<number>;
  sortino: Q<number>;
  maxDrawdown: Q<Drawdown>;
  /** Closed trips: the share that made money, and the average return of the winners and of the losers. */
  winRate: Q<number>;
  avgWin: Q<number>;
  avgLoss: Q<number>;
  /** The average share of the portfolio in companies. */
  exposure: number;
  /** How many times a year the portfolio was replaced: half of what was bought and sold ÷ the average value ÷ years. */
  turnover: Q<number>;
  closedTrips: number;
  openTrips: number;
  fees: number;
}

/** Figures for a run (Sharpe and Sortino with a 0 % risk-free rate, 252 trading days a year). */
export function metrics(r: Run): Metrics {
  const start = r.equity[0];
  const end = r.equity[r.equity.length - 1];
  const years = yearsBetween(r.dates[0], r.dates[r.dates.length - 1]);
  const rs = simpleReturns(r.equity);
  const a = { periodsPerYear: TRADING_DAYS };
  const closed = r.trips.filter((x) => x.exitDate !== null);
  const wins = closed.filter((x) => x.pnl > 0).map((x) => x.ret);
  const losses = closed.filter((x) => x.pnl <= 0).map((x) => x.ret);
  const avgEquity = mean(r.equity);
  return {
    start,
    end,
    totalReturn: end / start - 1,
    cagr: years > 0 ? cagr(start, end, years) : fail("too_short"),
    sharpe: rs.ok ? sharpe(rs.value, a) : rs,
    sortino: rs.ok ? sortino(rs.value, a) : rs,
    maxDrawdown: maxDrawdown(r.equity),
    winRate: closed.length ? ok(wins.length / closed.length) : fail("empty"),
    avgWin: mean(wins),
    avgLoss: mean(losses),
    exposure: r.exposure.reduce((s, x) => s + x, 0) / r.exposure.length,
    turnover: avgEquity.ok && years > 0 ? ok(r.traded / 2 / avgEquity.value / years) : fail("too_short"),
    closedTrips: closed.length,
    openTrips: r.trips.length - closed.length,
    fees: r.fees,
  };
}

// ---- Walk-forward ---------------------------------------------------------------------------------

export interface WalkForwardOptions {
  capital: number;
  costs: Costs;
  exits: Exits;
  /** Days in each in-sample window, where the settings are chosen, and in each out-of-sample window after it. */
  inSample: number;
  outOfSample: number;
  /** The first day any window may use. */
  from?: number;
}

export interface Window {
  inFrom: string;
  inTo: string;
  outFrom: string;
  outTo: string;
  /** The settings with the best in-sample Sharpe ratio (the first listed on a tie); its Sharpe there, null when none traded. */
  chosen: Rule;
  inSharpe: number | null;
  inReturn: number;
  outReturn: number;
}

export interface WalkForward {
  windows: Window[];
  /** The out-of-sample days run as one test, each window with the settings its in-sample window chose. */
  run: Run;
  /** The in-sample figures of the chosen settings, averaged over the windows: for contrast only. */
  inSample: { sharpe: number | null; cagr: number | null };
}

/**
 * Rolling windows: choose among `grid` on `inSample` days, then trade the next `outOfSample` days
 * with the choice; step forward by `outOfSample`. Only the out-of-sample days make the result.
 */
export function walkForward(m: Market, grid: readonly Rule[], o: WalkForwardOptions): Q<WalkForward> {
  const days = m.dates.length;
  const first = o.from ?? 0;
  if (!grid.length) return fail("empty");
  if (!(o.inSample >= 21 && o.outOfSample >= 21) || !Number.isInteger(o.inSample) || !Number.isInteger(o.outOfSample)) return fail("invalid_input");
  const spans: { inFrom: number; inTo: number; outFrom: number; outTo: number }[] = [];
  for (let s = first; ; s += o.outOfSample) {
    const inTo = s + o.inSample - 1;
    const outFrom = inTo + 1;
    const outTo = Math.min(outFrom + o.outOfSample - 1, days - 1);
    if (outTo - outFrom + 1 < 21) break; // under a month out of sample says nothing
    spans.push({ inFrom: s, inTo, outFrom, outTo });
    if (outTo === days - 1) break;
  }
  if (!spans.length) return fail("too_short");

  const base = { capital: o.capital, costs: o.costs, exits: o.exits };
  const windows: Window[] = [];
  const inCagr: number[] = [];
  for (const w of spans) {
    let best: { rule: Rule; sharpe: number | null; ret: number; cagr: number | null } | null = null;
    for (const rule of grid) {
      const r = simulate(m, rule, { ...base, from: w.inFrom, to: w.inTo });
      if (!r.ok) return r;
      const f = metrics(r.value);
      const s = f.sharpe.ok ? f.sharpe.value : null;
      if (!best || (s !== null && (best.sharpe === null || s > best.sharpe))) best = { rule, sharpe: s, ret: f.totalReturn, cagr: f.cagr.ok ? f.cagr.value : null };
    }
    windows.push({ inFrom: m.dates[w.inFrom], inTo: m.dates[w.inTo], outFrom: m.dates[w.outFrom], outTo: m.dates[w.outTo], chosen: best!.rule, inSharpe: best!.sharpe, inReturn: best!.ret, outReturn: 0 });
    if (best!.cagr !== null) inCagr.push(best!.cagr);
  }
  // One run over every out-of-sample day: the decision at the close before window k's first day
  // is window k's (its choice used data up to that close), so positions carry across windows.
  const plan = schedule((t) => {
    let k = 0;
    while (k + 1 < spans.length && t >= spans[k + 1].outFrom - 1) k++;
    return windows[k].chosen;
  });
  const run = simulate(m, plan, { ...base, from: spans[0].outFrom - 1, to: spans[spans.length - 1].outTo });
  if (!run.ok) return run;
  const at = new Map(run.value.dates.map((d, i) => [d, i]));
  for (const [k, w] of windows.entries()) {
    const a = at.get(m.dates[spans[k].outFrom - 1])!;
    const b = at.get(w.outTo)!;
    w.outReturn = run.value.equity[b] / run.value.equity[a] - 1;
  }
  const sharpes = windows.map((w) => w.inSharpe).filter((s): s is number => s !== null);
  return ok({
    windows,
    run: run.value,
    inSample: { sharpe: sharpes.length ? sharpes.reduce((s, x) => s + x, 0) / sharpes.length : null, cagr: inCagr.length ? inCagr.reduce((s, x) => s + x, 0) / inCagr.length : null },
  });
}
