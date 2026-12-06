// The backtester's settings and data, between the page, its API route and the engine
// (quant/backtest.ts). Pure: settings ↔ address, the walk-forward grids, how far each rule has to
// look back before it can trade, lining up stored series on one calendar, and SPY over the same days.
import type { Costs, Exits, Market, Rule } from "./quant/backtest";
import { cagr, maxDrawdown, sharpe, simpleReturns, yearsBetween, type Drawdown, type Q } from "./quant";

/** Most companies one test holds (a saved screen's first ones by its order). */
export const MAX_BACKTEST = 50;
/** Walk-forward windows: two years to choose the settings, then six months to trade them. */
export const IN_SAMPLE = 504;
export const OUT_OF_SAMPLE = 126;
/** Momentum rebalances monthly. */
export const REBALANCE = 21;
/** A company whose stored prices end this many market days before the others is left out, not frozen. */
export const STALE_DAYS = 30;

export const UNIVERSES = ["yours", "screen", "funds"] as const;
export type Universe = (typeof UNIVERSES)[number];
export const RULES = ["ma", "rsi", "breakout", "momentum"] as const;
export type RuleKind = (typeof RULES)[number];

/** Broad index and sector funds: survivorship matters less for them than for companies. */
export const FUNDS = ["SPY", "QQQ", "IWM", "DIA", "TLT", "GLD", "XLK", "XLF", "XLE", "XLV", "XLY", "XLP", "XLI", "XLU", "XLB"] as const;

export interface Settings {
  universe: Universe;
  /** The saved screen's name, for the `screen` universe. */
  screen: string | null;
  rule: RuleKind;
  fast: number;
  slow: number;
  period: number;
  below: number;
  above: number;
  entry: number;
  exit: number;
  look: 126 | 252;
  top: number;
  /** Stop-loss and take-profit as percentages; null is off. */
  stop: number | null;
  take: number | null;
  fee: number;
  bps: number;
  slip: number;
  capital: number;
}

export const DEFAULTS: Settings = {
  universe: "yours",
  screen: null,
  rule: "ma",
  fast: 50,
  slow: 200,
  period: 14,
  below: 30,
  above: 70,
  entry: 55,
  exit: 20,
  look: 252,
  top: 5,
  stop: null,
  take: null,
  fee: 1,
  bps: 0,
  slip: 5,
  capital: 100_000,
};

export type NumKey = "fast" | "slow" | "period" | "below" | "above" | "entry" | "exit" | "top" | "stop" | "take" | "fee" | "bps" | "slip" | "capital";
/** What each number may be: its range, and whether it must be whole. */
export const LIMITS: Record<NumKey, { min: number; max: number; whole: boolean }> = {
  fast: { min: 2, max: 250, whole: true },
  slow: { min: 3, max: 300, whole: true },
  period: { min: 2, max: 50, whole: true },
  below: { min: 1, max: 99, whole: false },
  above: { min: 1, max: 99, whole: false },
  entry: { min: 2, max: 250, whole: true },
  exit: { min: 2, max: 250, whole: true },
  top: { min: 1, max: MAX_BACKTEST, whole: true },
  stop: { min: 1, max: 90, whole: false },
  take: { min: 1, max: 500, whole: false },
  fee: { min: 0, max: 100, whole: false },
  bps: { min: 0, max: 100, whole: false },
  slip: { min: 0, max: 200, whole: false },
  capital: { min: 1_000, max: 10_000_000, whole: false },
};
const NUM_KEYS = Object.keys(LIMITS) as NumKey[];

export function validNumber(k: NumKey, v: number): boolean {
  const l = LIMITS[k];
  return Number.isFinite(v) && v >= l.min && v <= l.max && (!l.whole || Number.isInteger(v));
}

/** Why a pair of settings can't go together, if it can't. */
export function settingsProblem(s: Settings): "fastSlow" | "belowAbove" | null {
  if (s.rule === "ma" && s.fast >= s.slow) return "fastSlow";
  if (s.rule === "rsi" && s.below >= s.above) return "belowAbove";
  return null;
}

const isUniverse = (v: string | null): v is Universe => !!v && (UNIVERSES as readonly string[]).includes(v);
const isRule = (v: string | null): v is RuleKind => !!v && (RULES as readonly string[]).includes(v);

/** Settings from the address; anything missing or out of range is the default. */
export function parseSettings(p: URLSearchParams): Settings {
  const s: Settings = { ...DEFAULTS };
  const u = p.get("u");
  if (isUniverse(u)) s.universe = u;
  const sc = p.get("sc");
  if (sc && sc.trim()) s.screen = sc.trim().slice(0, 60);
  const r = p.get("r");
  if (isRule(r)) s.rule = r;
  if (p.get("look") === "126") s.look = 126;
  for (const k of NUM_KEYS) {
    const raw = p.get(k);
    if (raw === null || raw.trim() === "") continue;
    if ((k === "stop" || k === "take") && raw === "off") continue;
    const n = Number(raw);
    if (validNumber(k, n)) s[k] = n;
  }
  return s;
}

/** The address for settings: only what differs from the defaults. */
export function writeSettings(s: Settings): string {
  const p = new URLSearchParams();
  if (s.universe !== DEFAULTS.universe) p.set("u", s.universe);
  if (s.universe === "screen" && s.screen) p.set("sc", s.screen);
  if (s.rule !== DEFAULTS.rule) p.set("r", s.rule);
  const used: NumKey[] = [
    ...((s.rule === "ma" ? ["fast", "slow"] : s.rule === "rsi" ? ["period", "below", "above"] : s.rule === "breakout" ? ["entry", "exit"] : ["top"]) as NumKey[]),
    "stop",
    "take",
    "fee",
    "bps",
    "slip",
    "capital",
  ];
  if (s.rule === "momentum" && s.look !== DEFAULTS.look) p.set("look", String(s.look));
  for (const k of used) if (s[k] !== DEFAULTS[k] && s[k] !== null) p.set(k, String(s[k]));
  return p.toString();
}

/** The engine's rule for the settings (momentum's top capped at the companies there are). */
export function ruleOf(s: Settings, companies: number): Rule {
  if (s.rule === "ma") return { kind: "ma", fast: s.fast, slow: s.slow };
  if (s.rule === "rsi") return { kind: "rsi", period: s.period, below: s.below, above: s.above };
  if (s.rule === "breakout") return { kind: "breakout", entry: s.entry, exit: s.exit };
  return { kind: "momentum", lookback: s.look, top: Math.max(1, Math.min(s.top, companies)), every: REBALANCE };
}

export const costsOf = (s: Settings): Costs => ({ fixed: s.fee, bps: s.bps, slippageBps: s.slip });
export const exitsOf = (s: Settings): Exits => ({ stopLoss: s.stop === null ? null : s.stop / 100, takeProfit: s.take === null ? null : s.take / 100 });

/** Market days a rule needs behind it before its first decision. */
export function warmup(r: Rule): number {
  if (r.kind === "ma") return r.slow;
  if (r.kind === "rsi") return r.period + 1;
  if (r.kind === "breakout") return Math.max(r.entry, r.exit);
  return r.lookback;
}

/** The settings a walk-forward test chooses among, for each kind of rule. */
export function gridOf(kind: RuleKind, companies: number): Rule[] {
  if (kind === "ma")
    return [
      [10, 50],
      [20, 50],
      [20, 100],
      [50, 100],
      [50, 200],
      [100, 200],
    ].map(([fast, slow]) => ({ kind, fast, slow }));
  if (kind === "rsi") return [20, 30, 40].flatMap((below) => [60, 70, 80].map((above) => ({ kind, period: 14, below, above })));
  if (kind === "breakout")
    return [
      [20, 10],
      [55, 10],
      [55, 20],
      [100, 20],
      [100, 50],
    ].map(([entry, exit]) => ({ kind, entry, exit }));
  const tops = [1, 3, 5, 10].filter((k) => k < companies);
  return [126, 252].flatMap((lookback) => (tops.length ? tops : [1]).map((top) => ({ kind, lookback, top, every: REBALANCE })));
}

// ---- Prices on one calendar -----------------------------------------------------------------------

export interface Daily {
  time: string;
  open: number;
  close: number;
}

/** What the API sends: every company's opens and closes on one calendar, and SPY's closes. */
export interface BacktestPayload {
  universe: Universe;
  dates: string[];
  companies: { symbol: string; open: (number | null)[]; close: (number | null)[] }[];
  spy: (number | null)[] | null;
  /** Companies not in the test, and why: never stored yet (each request stores a few), a failed read, or prices ending too early. */
  leftOut: { symbol: string; reason: string; through?: string }[];
  source: string;
  /** The oldest renewal among the series used. */
  pricesAt: string | null;
  /** For a saved screen: how many companies it matched (the test takes the first MAX_BACKTEST). */
  matched?: number;
}

const round4 = (x: number) => Math.round(x * 1e4) / 1e4;

/**
 * Lines companies up on one calendar. The test ends on the last day every kept company has; a
 * company whose prices end STALE_DAYS market days before the latest is left out rather than frozen.
 */
export function alignSeries(series: { symbol: string; days: Daily[] }[], spy: Daily[] | null): Pick<BacktestPayload, "dates" | "companies" | "spy" | "leftOut"> {
  const leftOut: BacktestPayload["leftOut"] = [];
  const usable = series.filter((s) => s.days.length > 0);
  const all = [...new Set(usable.flatMap((s) => s.days.map((d) => d.time)))].sort();
  const pos = new Map(all.map((d, i) => [d, i]));
  const latest = all.length - 1;
  const kept = usable.filter((s) => {
    const last = s.days[s.days.length - 1].time;
    if (latest - pos.get(last)! > STALE_DAYS) {
      leftOut.push({ symbol: s.symbol, reason: "stale", through: last });
      return false;
    }
    return true;
  });
  if (!kept.length) return { dates: [], companies: [], spy: null, leftOut };
  const end = kept.reduce((e, s) => (s.days[s.days.length - 1].time < e ? s.days[s.days.length - 1].time : e), all[latest]);
  const dates = [...new Set(kept.flatMap((s) => s.days.map((d) => d.time)))].filter((d) => d <= end).sort();
  const at = new Map(dates.map((d, i) => [d, i]));
  const row = (days: Daily[], pick: (d: Daily) => number) => {
    const out: (number | null)[] = new Array(dates.length).fill(null);
    for (const d of days) {
      const i = at.get(d.time);
      if (i !== undefined && d.open > 0 && d.close > 0) out[i] = round4(pick(d));
    }
    return out;
  };
  return {
    dates,
    companies: kept.map((s) => ({ symbol: s.symbol, open: row(s.days, (d) => d.open), close: row(s.days, (d) => d.close) })),
    spy: spy && spy.length ? row(spy, (d) => d.close) : null,
    leftOut,
  };
}

export const marketOf = (p: BacktestPayload): Market => ({
  dates: p.dates,
  symbols: p.companies.map((c) => c.symbol),
  open: p.companies.map((c) => c.open),
  close: p.companies.map((c) => c.close),
});

// ---- SPY over the same days ---------------------------------------------------------------------

export interface Benchmark {
  /** SPY's value with the same starting money, on each day of the run. */
  equity: number[];
  totalReturn: number;
  cagr: Q<number>;
  sharpe: Q<number>;
  maxDrawdown: Q<Drawdown>;
}

/**
 * SPY bought at the close of the run's first day and held, valued at each close (the last close
 * on a day SPY has none). Null when SPY has no close on or before the first day.
 */
export function benchmarkOver(dates: readonly string[], spy: readonly (number | null)[], from: number, to: number, capital: number): Benchmark | null {
  let last: number | null = null;
  for (let t = from; t >= 0 && last === null; t--) last = spy[t];
  if (last === null) return null;
  const base = last;
  const equity: number[] = [];
  for (let t = from; t <= to; t++) {
    if (spy[t] !== null) last = spy[t];
    equity.push((capital * last!) / base);
  }
  const rs = simpleReturns(equity);
  const years = yearsBetween(dates[from], dates[to]);
  return {
    equity,
    totalReturn: equity[equity.length - 1] / capital - 1,
    cagr: years > 0 ? cagr(capital, equity[equity.length - 1], years) : { ok: false, reason: "too_short" },
    sharpe: rs.ok ? sharpe(rs.value, { periodsPerYear: 252 }) : rs,
    maxDrawdown: maxDrawdown(equity),
  };
}

/** The drawdown at each value: how far below its running peak, as a negative fraction. */
export function underwater(values: readonly number[]): number[] {
  let peak = -Infinity;
  return values.map((v) => {
    peak = Math.max(peak, v);
    return peak > 0 ? v / peak - 1 : 0;
  });
}
