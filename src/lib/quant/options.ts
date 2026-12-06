// European option prices and Greeks (Black–Scholes–Merton with a continuous dividend yield).
// Educational: a model price from the inputs you give it, not a market quote.
import { normCdf, normPdf } from "./normal";
import { fail, ok, type Q } from "./result";

export type OptionType = "call" | "put";

export interface OptionInputs {
  type: OptionType;
  spot: number; // S, the underlying's price
  strike: number; // K
  years: number; // T, time to expiry in years
  rate: number; // r, continuously compounded risk-free rate (0.05 = 5 %)
  vol: number; // σ, annual volatility (0.2 = 20 %)
  dividendYield?: number; // q, continuous (default 0)
}

export interface OptionValue {
  price: number;
  d1: number;
  d2: number;
  delta: number; // ∂V/∂S
  gamma: number; // ∂²V/∂S²
  /** ∂V/∂t per year (negative: value lost as time passes); per calendar day is ÷ 365. */
  theta: number;
  thetaPerDay: number;
  /** ∂V/∂σ per 1.00 of volatility; per point of volatility (1 %) is ÷ 100. */
  vega: number;
  vegaPerPoint: number;
  /** ∂V/∂r per 1.00 of rate; per point (1 %) is ÷ 100. */
  rho: number;
  rhoPerPoint: number;
}

/** What the option is worth at expiry. */
export function intrinsic(type: OptionType, spot: number, strike: number): number {
  return type === "call" ? Math.max(0, spot - strike) : Math.max(0, strike - spot);
}

export function blackScholes(o: OptionInputs): Q<OptionValue> {
  const q = o.dividendYield ?? 0;
  const { spot: S, strike: K, years: T, rate: r, vol: s } = o;
  if (![S, K, T, r, s, q].every(Number.isFinite) || !(S > 0) || !(K > 0) || !(T > 0) || !(s > 0)) return fail("invalid_input");
  const sqrtT = Math.sqrt(T);
  const d1 = (Math.log(S / K) + (r - q + (s * s) / 2) * T) / (s * sqrtT);
  const d2 = d1 - s * sqrtT;
  const dq = Math.exp(-q * T);
  const dr = Math.exp(-r * T);
  const pdf = normPdf(d1);
  const gamma = (dq * pdf) / (S * s * sqrtT);
  const vega = S * dq * pdf * sqrtT;
  const decay = -(S * dq * pdf * s) / (2 * sqrtT);
  const call = o.type === "call";
  const price = call ? S * dq * normCdf(d1) - K * dr * normCdf(d2) : K * dr * normCdf(-d2) - S * dq * normCdf(-d1);
  const delta = call ? dq * normCdf(d1) : dq * (normCdf(d1) - 1);
  const theta = call ? decay - r * K * dr * normCdf(d2) + q * S * dq * normCdf(d1) : decay + r * K * dr * normCdf(-d2) - q * S * dq * normCdf(-d1);
  const rho = call ? K * T * dr * normCdf(d2) : -K * T * dr * normCdf(-d2);
  return ok({ price, d1, d2, delta, gamma, theta, thetaPerDay: theta / 365, vega, vegaPerPoint: vega / 100, rho, rhoPerPoint: rho / 100 });
}
