// Your result against the same money in a benchmark (Long & Nickels' index comparison method,
// 1996): every buy you made buys the benchmark with the same dollars at that day's close, and
// every sale sells the same dollars of it. Both sides then had the same money in and out on the
// same days, so their results compare directly, whatever the timing of your trades.
import { fail, ok, type Q } from "./result";

/** Money into the portfolio (a buy, fees included: positive) or out of it (a sale's proceeds after fees: negative). */
export interface CashFlow {
  date: string;
  amount: number;
}

export interface SameMoney {
  /** Everything put in. */
  invested: number;
  /** Everything taken out. */
  withdrawn: number;
  /** Benchmark units held at the end. */
  units: number;
  /** What those units are worth now. */
  value: number;
  /** value + withdrawn − invested. */
  result: number;
  /** result ÷ invested. */
  ret: number;
}

const EPS = 1e-9;

/** Money in first, then money out, within a day (as the trade record books them). */
export function orderFlows(flows: readonly CashFlow[]): CashFlow[] {
  return [...flows].sort((a, b) => a.date.localeCompare(b.date) || (a.amount > 0 === b.amount > 0 ? 0 : a.amount > 0 ? -1 : 1));
}

/**
 * The same flows in a benchmark. `closeOn(date)` is its close on that date (or the last one before
 * it); null when there's none (the date is before its history). `priceNow` values the units today.
 * Fails when nothing was put in, a price is missing, or a sale takes out more than the benchmark
 * holding is worth then (the comparison can't follow you).
 */
export function sameMoneyIn(flows: readonly CashFlow[], closeOn: (date: string) => number | null, priceNow: number): Q<SameMoney> {
  if (!Number.isFinite(priceNow) || priceNow <= 0) return fail("invalid_input");
  if (flows.some((f) => !Number.isFinite(f.amount))) return fail("invalid_input");
  let units = 0;
  let invested = 0;
  let withdrawn = 0;
  for (const f of orderFlows(flows)) {
    const p = closeOn(f.date);
    if (p === null) return fail("missing_price");
    if (!Number.isFinite(p) || p <= 0) return fail("invalid_input");
    if (f.amount > 0) invested += f.amount;
    else withdrawn -= f.amount;
    units += f.amount / p;
    if (units < -EPS) return fail("overdrawn");
  }
  if (invested <= 0) return fail("empty");
  const value = units * priceNow;
  const result = value + withdrawn - invested;
  return ok({ invested, withdrawn, units, value, result, ret: result / invested });
}
