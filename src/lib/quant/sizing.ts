// Position-sizing arithmetic. Descriptive: how many shares a rule gives, never whether to trade.
import { fail, ok, type Q } from "./result";

/**
 * Kelly fraction for a bet won with probability p that pays b per 1 risked and loses the stake
 * otherwise: f* = p − (1 − p) ÷ b (Kelly, 1956). Negative means the odds don't favour the bet.
 */
export function kellyFraction(winProbability: number, payoffRatio: number): Q<number> {
  const p = winProbability;
  const b = payoffRatio;
  if (!Number.isFinite(p) || !Number.isFinite(b) || !(p > 0 && p < 1) || !(b > 0)) return fail("invalid_input");
  return ok(p - (1 - p) / b);
}

export type Direction = "long" | "short";

export interface FixedFractional {
  account: number;
  /** Share of the account accepted as a loss if the stop is reached (0.01 = 1 %). */
  riskFraction: number;
  entry: number;
  stop: number;
  direction: Direction;
  /** Smallest tradable quantity: 1 share, or 0.001 when the broker sells fractions. */
  step?: number;
}

export interface SizeResult {
  shares: number;
  perShare: number; // loss per share between entry and stop
  budget: number; // account × riskFraction
  positionValue: number;
  moneyAtRisk: number; // shares × perShare
  fractionOfAccount: number; // positionValue ÷ account
  /** True when the account, not the risk budget, limits the shares. */
  capped: boolean;
}

/**
 * Fixed-fractional sizing: shares = account × risk fraction ÷ (entry − stop), rounded down to the
 * step, never more than the account can pay for. The stop must be on the losing side.
 */
export function fixedFractional(p: FixedFractional): Q<SizeResult> {
  const step = p.step ?? 1;
  const nums = [p.account, p.riskFraction, p.entry, p.stop, step];
  if (!nums.every(Number.isFinite) || !(p.account > 0) || !(p.riskFraction > 0 && p.riskFraction <= 1) || !(p.entry > 0) || !(p.stop > 0) || !(step > 0)) return fail("invalid_input");
  const perShare = p.direction === "long" ? p.entry - p.stop : p.stop - p.entry;
  if (!(perShare > 0)) return fail("invalid_input");
  const down = (x: number) => Math.floor(x / step + 1e-9) * step;
  const budget = p.account * p.riskFraction;
  const byRisk = down(budget / perShare);
  const byAccount = down(p.account / p.entry);
  const shares = Math.round(Math.min(byRisk, byAccount) * 1e6) / 1e6;
  const positionValue = shares * p.entry;
  return ok({ shares, perShare, budget, positionValue, moneyAtRisk: shares * perShare, fractionOfAccount: positionValue / p.account, capped: byAccount < byRisk });
}

/** A stop n average true ranges from the entry, on the losing side. */
export function atrStop(entry: number, atr: number, multiple: number, direction: Direction): Q<number> {
  if (![entry, atr, multiple].every(Number.isFinite) || !(entry > 0) || !(atr > 0) || !(multiple > 0)) return fail("invalid_input");
  const stop = direction === "long" ? entry - multiple * atr : entry + multiple * atr;
  return stop > 0 ? ok(stop) : fail("invalid_input");
}
