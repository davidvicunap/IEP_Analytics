// The home dashboard's figures, pure and tested: what you hold is worth, the day's move, your
// result since the first trade (to compare with the same money in SPY and QQQ, quant/benchmark),
// and where the money sits (by position and by the SEC's industry). The hub reads the inputs
// (trades, quotes, the price store's benchmark history, SEC summaries) and shows the result.
import type { CashFlow } from "./quant/benchmark";
import type { Lot, Trade } from "./trades";
import type { Candle } from "./types";

/** The funds your result is set against (their prices are read with your companies'). */
export const BENCHMARKS = ["SPY", "QQQ"] as const;

/** Each trade as money in (a buy, fees included) or out (a sale's proceeds after fees). */
export function flowsOf(trades: readonly Pick<Trade, "date" | "side" | "shares" | "price" | "fees">[]): CashFlow[] {
  return trades.map((t) => ({ date: t.date, amount: t.side === "buy" ? t.shares * t.price + t.fees : -(t.shares * t.price - t.fees) }));
}

/** A daily series' close on a date, or the last one before it (a weekend, a holiday); null before its first day. */
export function closeOn(days: readonly Pick<Candle, "time" | "close">[]): (date: string) => number | null {
  return (date) => {
    let lo = 0;
    let hi = days.length - 1;
    let found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (days[mid].time <= date) {
        found = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    return found === -1 ? null : days[found].close;
  };
}

export interface PriceNow {
  price: number;
  /** Today's change against the previous close. */
  change: number;
}

export interface Weight {
  key: string;
  value: number;
  /** Of the priced holdings' value. */
  weight: number;
}

export interface Summary {
  /** What the priced holdings are worth. */
  value: number;
  /** Held stocks without a price: left out of every figure that needs one. */
  unpriced: string[];
  /** The day's move of what you hold now (shares bought today count from their price). Null without a priced holding. */
  day: { change: number; pct: number } | null;
  /** Since the first trade: what you hold now plus what you took out, less what you put in. Null when a holding has no price, or the record sells shares it never bought. */
  result: { invested: number; withdrawn: number; result: number; ret: number } | null;
  /** The first trade's date. */
  since: string | null;
  /** The priced holdings, largest first. */
  positions: Weight[];
}

export function summarize(input: { lots: readonly Lot[]; trades: readonly Trade[]; oversold: boolean; price: (symbol: string) => PriceNow | null; today: string }): Summary {
  const { lots, trades, price, today } = input;
  const bySymbol = new Map<string, number>();
  const unpriced = new Set<string>();
  let value = 0;
  let change = 0;
  let base = 0;
  for (const l of lots) {
    const p = price(l.symbol);
    if (!p) {
      unpriced.add(l.symbol);
      continue;
    }
    const v = l.shares * p.price;
    value += v;
    bySymbol.set(l.symbol, (bySymbol.get(l.symbol) ?? 0) + v);
    const from = l.date === today ? l.price : p.price - p.change;
    change += l.shares * (p.price - from);
    base += l.shares * from;
  }
  const positions = [...bySymbol]
    .map(([key, v]) => ({ key, value: v, weight: value > 0 ? v / value : 0 }))
    .sort((a, b) => b.value - a.value || a.key.localeCompare(b.key));
  const flows = flowsOf(trades);
  const invested = flows.reduce((s, f) => s + (f.amount > 0 ? f.amount : 0), 0);
  const withdrawn = flows.reduce((s, f) => s + (f.amount < 0 ? -f.amount : 0), 0);
  const result = unpriced.size === 0 && !input.oversold && invested > 0 ? { invested, withdrawn, result: value + withdrawn - invested, ret: (value + withdrawn - invested) / invested } : null;
  const since = trades.length ? trades.reduce((a, t) => (t.date < a ? t.date : a), trades[0].date) : null;
  return {
    value,
    unpriced: [...unpriced],
    day: positions.length && base > 0 ? { change, pct: change / base } : null,
    result,
    since,
    positions,
  };
}

/** Holdings grouped (by industry, say): `groupOf` null puts one in the "unknown" group (key ""). Largest first, unknown last. */
export function groupWeights(positions: readonly Weight[], groupOf: (symbol: string) => string | null): Weight[] {
  const total = positions.reduce((s, p) => s + p.value, 0);
  const by = new Map<string, number>();
  for (const p of positions) {
    const g = groupOf(p.key) ?? "";
    by.set(g, (by.get(g) ?? 0) + p.value);
  }
  return [...by]
    .map(([key, v]) => ({ key, value: v, weight: total > 0 ? v / total : 0 }))
    .sort((a, b) => (a.key === "" ? 1 : b.key === "" ? -1 : b.value - a.value || a.key.localeCompare(b.key)));
}

/** At most `n` slices: the rest folded into one "other" slice (key null) at the end. */
export function topSlices(weights: readonly Weight[], n: number): (Omit<Weight, "key"> & { key: string | null })[] {
  if (weights.length <= n) return [...weights];
  const head = weights.slice(0, n - 1);
  const rest = weights.slice(n - 1);
  return [...head, { key: null, value: rest.reduce((s, w) => s + w.value, 0), weight: rest.reduce((s, w) => s + w.weight, 0) }];
}
