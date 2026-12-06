// Every quant function that can't give a meaningful number says why instead of returning NaN,
// Infinity or a 0 that would read as a real result.

export type QuantReason =
  | "empty" // no observations
  | "too_short" // fewer observations than the calculation needs
  | "length_mismatch" // paired series of different lengths
  | "zero_variance" // the series doesn't move, so a ratio by its spread has no meaning
  | "no_downside" // no returns below the target: the downside deviation is 0
  | "invalid_input" // a value outside the domain (a negative price, a probability above 1, NaN…)
  | "missing_price" // a date with no price to value it at (before the stored history)
  | "overdrawn" // a sale takes out more than the comparison holds, so it can't follow you
  | "look_ahead"; // a backtest rule asked for a day after the one it decides on

export type Q<T> = { ok: true; value: T } | { ok: false; reason: QuantReason };

export const ok = <T>(value: T): Q<T> => ({ ok: true, value });
export const fail = (reason: QuantReason): { ok: false; reason: QuantReason } => ({ ok: false, reason });

/** The value, or null when the calculation failed (for callers that only need "is there a number"). */
export const valueOr = <T>(q: Q<T>): T | null => (q.ok ? q.value : null);

/** The value of a calculation already known to succeed (its inputs were checked); throws otherwise. */
export function must<T>(q: Q<T>): T {
  if (!q.ok) throw new Error(`quant: ${q.reason}`);
  return q.value;
}

export const allFinite = (xs: readonly number[]) => xs.every(Number.isFinite);
