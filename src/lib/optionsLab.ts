// The options lab's rules (pure): what the page needs before it can price anything, the legs with
// their premiums filled (the model's until you type one), the prices to draw the payoff over,
// the risk-free rate for the expiry from the Treasury curve and a starting volatility from past
// closes. The maths is quant/strategy.ts over quant/options.ts. Page: components/options/.
import { annualizedVolatility } from "./quant/risk";
import { logReturns } from "./quant/returns";
import { fail, ok, type Q } from "./quant/result";
import { CONTRACT, continuousFromBondYield, curveAt, intrinsicPnl, legValue, pnlAt, templateLegs, type Leg, type LegKind, type Market, type Side, type TemplateId } from "./quant/strategy";

export const MAX_LEGS = 6;
export const DEFAULT_DAYS = 30;
export const MAX_DAYS = 1095;
/** Daily returns behind the starting volatility: the past year's market days. */
export const VOL_DAYS = 252;
/** Points sampled across the price range (strikes are added so the kinks stay sharp). */
export const CURVE_POINTS = 121;

/** A leg as the lab holds it while you type: a price of null means "the model's". */
export interface LabLeg {
  id: string;
  kind: LegKind;
  side: Side;
  quantity: number | null;
  strike: number | null;
  price: number | null;
}

export interface LabInputs {
  spot: number | null;
  days: number | null;
  /** Fractions: 0.25 for 25 %. */
  vol: number | null;
  rate: number | null;
  dividendYield: number | null;
}

export type LabMissing = "spot" | "days" | "vol" | "rate" | "dividendYield";

export type Ready = { ok: true; spot: number; days: number; years: number; market: Market } | { ok: false; missing: LabMissing[] };

/** What's still missing or out of range before the lab can price a leg. */
export function readiness(i: LabInputs): Ready {
  const missing: LabMissing[] = [];
  if (i.spot === null || !(i.spot > 0)) missing.push("spot");
  if (i.days === null || !Number.isInteger(i.days) || i.days < 1 || i.days > MAX_DAYS) missing.push("days");
  if (i.vol === null || !(i.vol > 0) || i.vol > 5) missing.push("vol");
  if (i.rate === null || !Number.isFinite(i.rate) || Math.abs(i.rate) > 0.5) missing.push("rate");
  if (i.dividendYield === null || !(i.dividendYield >= 0) || i.dividendYield > 0.5) missing.push("dividendYield");
  if (missing.length) return { ok: false, missing };
  return { ok: true, spot: i.spot!, days: i.days!, years: i.days! / 365, market: { rate: i.rate!, dividendYield: i.dividendYield!, vol: i.vol! } };
}

const cents = (v: number) => Math.round(v * 100) / 100;

/** Which legs can't be priced as typed (a missing quantity, or an option without a strike). */
export function badLegs(legs: readonly LabLeg[]): string[] {
  return legs.filter((l) => l.quantity === null || !(l.quantity > 0) || (l.kind !== "stock" && (l.strike === null || !(l.strike > 0))) || (l.price !== null && l.price < 0)).map((l) => l.id);
}

/**
 * Every leg with a price: what you typed, or the model's today (Black–Scholes at your volatility,
 * in cents, as premiums are quoted; stock at the price). `model[i]` says which.
 */
export function pricedLegs(legs: readonly LabLeg[], r: Extract<Ready, { ok: true }>): Q<{ legs: Leg[]; model: boolean[] }> {
  if (legs.length === 0) return fail("empty");
  if (badLegs(legs).length) return fail("invalid_input");
  const out: Leg[] = [];
  const model: boolean[] = [];
  for (const l of legs) {
    const base = { kind: l.kind, side: l.side, quantity: l.quantity!, strike: l.kind === "stock" ? 0 : l.strike! };
    if (l.price !== null) {
      out.push({ ...base, price: l.price });
      model.push(false);
      continue;
    }
    const v = legValue({ ...base, price: 0 }, r.spot, r.years, r.market);
    if (!v.ok) return v;
    out.push({ ...base, price: cents(v.value) });
    model.push(true);
  }
  return ok({ legs: out, model });
}

/** The prices to draw over: the spot ±30 %, widened to show every strike and breakeven. */
export function priceRange(spot: number, strikes: readonly number[], breakevens: readonly number[]): [number, number] {
  const lo = Math.min(spot * 0.7, ...strikes.map((k) => k * 0.9), ...breakevens.map((b) => b * 0.95));
  const hi = Math.max(spot * 1.3, ...strikes.map((k) => k * 1.1), ...breakevens.map((b) => b * 1.05));
  return [Math.max(0, lo), hi];
}

export interface CurvePoint {
  price: number;
  /** Profit or loss at expiry. */
  expiry: number;
  /** Profit or loss with `yearsLeft` to go (null when that's expiry itself). */
  before: number | null;
}

/** The position's profit or loss across a range of prices, at expiry and with `yearsLeft` to go. */
export function payoffCurve(legs: readonly Leg[], range: readonly [number, number], yearsLeft: number, market: Market, points = CURVE_POINTS): Q<CurvePoint[]> {
  const [lo, hi] = range;
  if (!(hi > lo) || points < 2) return fail("invalid_input");
  const xs = new Set<number>();
  for (let i = 0; i < points; i++) xs.add(lo + ((hi - lo) * i) / (points - 1));
  for (const l of legs) if (l.kind !== "stock" && l.strike > lo && l.strike < hi) xs.add(l.strike);
  const out: CurvePoint[] = [];
  for (const price of [...xs].sort((a, b) => a - b)) {
    const e = pnlAt(legs, price, 0, market);
    if (!e.ok) return e;
    let before: number | null = null;
    if (yearsLeft > 0) {
      const b = pnlAt(legs, price, yearsLeft, market);
      if (!b.ok) return b;
      before = b.value;
    }
    out.push({ price, expiry: e.value, before });
  }
  return ok(out);
}

/** The risk-free rate for an expiry `days` away: the Treasury curve read there, made continuous. */
export function rateForExpiry(points: readonly { years: number; yield: number }[], days: number): Q<number> {
  const y = curveAt(points, days / 365);
  return y.ok ? continuousFromBondYield(y.value) : y;
}

/** A starting volatility: the last VOL_DAYS daily log returns, annualized over 252 market days. */
export function pastVolatility(closes: readonly number[]): Q<number> {
  if (closes.length < 61) return fail("too_short");
  const r = logReturns(closes.slice(-(VOL_DAYS + 1)));
  return r.ok ? annualizedVolatility(r.value, 252) : r;
}

let seq = 0;
export const newLegId = () => `leg${++seq}`;

/** A template's legs around `spot`, every premium the model's until you type one. */
export function templateToLab(id: TemplateId, spot: number): LabLeg[] {
  return templateLegs(id, spot).map((l) => ({ id: newLegId(), kind: l.kind, side: l.side, quantity: l.quantity, strike: l.kind === "stock" ? null : l.strike, price: null }));
}

/** A new leg: one at-the-money call, or (once there are options) the same strike as the last one. */
export function blankLeg(spot: number | null, legs: readonly LabLeg[]): LabLeg {
  const last = [...legs].reverse().find((l) => l.kind !== "stock" && l.strike !== null);
  const strike = last?.strike ?? (spot ? templateLegs("long-call", spot)[0].strike : null);
  return { id: newLegId(), kind: "call", side: "long", quantity: 1, strike, price: null };
}

/** Shares a lab leg stands for (for labels: "1 contract · 100 shares"). */
export const sharesOf = (l: Pick<LabLeg, "kind" | "quantity">) => (l.quantity ?? 0) * (l.kind === "stock" ? 1 : CONTRACT);

/**
 * A leg switched to another type: a contract becomes its 100 shares and back, an option gets the
 * last strike (or one at the money), and the price goes back to the model's.
 */
export function changeKind(l: LabLeg, kind: LegKind, spot: number | null, legs: readonly LabLeg[]): LabLeg {
  if (kind === l.kind) return l;
  const shares = sharesOf(l);
  if (kind === "stock") return { ...l, kind, quantity: shares > 0 ? shares : CONTRACT, strike: null, price: null };
  const quantity = l.kind === "stock" ? Math.max(1, Math.round((l.quantity ?? CONTRACT) / CONTRACT)) : l.quantity;
  return { ...l, kind, quantity, strike: l.strike ?? blankLeg(spot, legs).strike, price: null };
}

/**
 * Where the payoff at expiry reaches `value` (its best or worst): each stretch of prices, from a
 * price of 0 or a strike to a strike, the last one without end when the payoff is flat above the
 * highest strike. An iron condor's worst case is two stretches, one on each side.
 */
export function whereAtExpiry(legs: readonly Leg[], value: number): { from: number; to: number }[] {
  const xs = [0, ...[...new Set(legs.filter((l) => l.kind !== "stock").map((l) => l.strike))].sort((a, b) => a - b)];
  const ys = xs.map((x) => intrinsicPnl(legs, x));
  const near = (y: number) => Math.abs(y - value) < 1e-6 * Math.max(1, Math.abs(value));
  const flatAbove = Math.abs(legs.reduce((t, l) => t + (l.kind === "put" ? 0 : (l.side === "long" ? 1 : -1) * l.quantity * (l.kind === "stock" ? 1 : CONTRACT)), 0)) < 1e-9;
  const out: { from: number; to: number }[] = [];
  for (let i = 0; i < xs.length; i++) {
    if (!near(ys[i])) continue;
    let j = i;
    while (j + 1 < xs.length && near(ys[j + 1])) j++;
    out.push({ from: xs[i], to: j === xs.length - 1 && flatAbove ? Infinity : xs[j] });
    i = j;
  }
  return out;
}
