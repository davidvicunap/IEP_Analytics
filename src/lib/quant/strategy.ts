// Option strategies: a position of calls, puts and stock, what it pays at expiry and what it's
// worth before then (Black–Scholes–Merton, options.ts), its breakevens, best and worst case and
// its Greeks. European exercise, one expiry for every leg. Educational: the premiums and the
// volatility are inputs, not market quotes.
import { blackScholes, intrinsic } from "./options";
import { allFinite, fail, ok, type Q } from "./result";

export type LegKind = "call" | "put" | "stock";
export type Side = "long" | "short";

/** Shares one US equity option contract covers. */
export const CONTRACT = 100;

export interface Leg {
  kind: LegKind;
  side: Side;
  /** Contracts for an option (each covers CONTRACT shares), shares for stock. */
  quantity: number;
  /** An option's strike; ignored for stock. */
  strike: number;
  /** Per share: the premium paid (long) or received (short), or the stock's entry price. */
  price: number;
  /** An option's volatility (0.25 = 25 %); the market's when left out. */
  vol?: number;
}

export interface Market {
  /** Continuously compounded risk-free rate (0.04 = 4 %). */
  rate: number;
  /** Continuous dividend yield. */
  dividendYield: number;
  /** Volatility for options that don't carry their own. */
  vol: number;
}

const sign = (l: Leg) => (l.side === "long" ? 1 : -1);
/** Shares a leg stands for. */
export const unitsOf = (l: Leg) => l.quantity * (l.kind === "stock" ? 1 : CONTRACT);

function checkLegs(legs: readonly Leg[]): Q<true> {
  if (legs.length === 0) return fail("empty");
  for (const l of legs) {
    if (!allFinite([l.quantity, l.price]) || !(l.quantity > 0) || l.price < 0) return fail("invalid_input");
    if (l.kind !== "stock" && !(Number.isFinite(l.strike) && l.strike > 0)) return fail("invalid_input");
  }
  return ok(true);
}

/** What one share of a leg is worth at price `spot` with `years` left (0 or less: at expiry). */
export function legValue(l: Leg, spot: number, years: number, m: Market): Q<number> {
  if (!(Number.isFinite(spot) && spot >= 0)) return fail("invalid_input");
  if (l.kind === "stock") return ok(spot);
  if (years <= 0 || spot === 0) return ok(intrinsic(l.kind, spot, l.strike));
  const v = blackScholes({ type: l.kind, spot, strike: l.strike, years, rate: m.rate, vol: l.vol ?? m.vol, dividendYield: m.dividendYield });
  return v.ok ? ok(v.value.price) : v;
}

/** Profit or loss of the whole position, in dollars, at `spot` with `years` left. */
export function pnlAt(legs: readonly Leg[], spot: number, years: number, m: Market): Q<number> {
  const c = checkLegs(legs);
  if (!c.ok) return c;
  let total = 0;
  for (const l of legs) {
    const v = legValue(l, spot, years, m);
    if (!v.ok) return v;
    total += sign(l) * unitsOf(l) * (v.value - l.price);
  }
  return ok(total);
}

/** What opening the position costs: positive is paid (a debit), negative received (a credit). */
export function netCost(legs: readonly Leg[]): number {
  return legs.reduce((s, l) => s + sign(l) * unitsOf(l) * l.price, 0);
}

export interface ExpiryProfile {
  /** Prices at expiry where the position neither gains nor loses, lowest first. */
  breakevens: number[];
  /** The most it can make at expiry; null when there's no limit (it rises with the price). */
  maxGain: number | null;
  /** The worst result at expiry (negative for a loss); null when there's no limit. */
  maxLoss: number | null;
  /** Dollars gained per $1 of the price above the highest strike. */
  slopeAbove: number;
}

/**
 * The payoff at expiry is straight between strikes, so its extremes are at a price of 0, at a
 * strike, or without limit above the highest strike when it still rises (or falls) there.
 */
/** Profit or loss at expiry at price `spot` (legs already checked). */
export function intrinsicPnl(legs: readonly Leg[], spot: number): number {
  return legs.reduce((t, l) => t + sign(l) * unitsOf(l) * ((l.kind === "stock" ? spot : intrinsic(l.kind, spot, l.strike)) - l.price), 0);
}

export function expiryProfile(legs: readonly Leg[]): Q<ExpiryProfile> {
  const c = checkLegs(legs);
  if (!c.ok) return c;
  const at = (s: number) => intrinsicPnl(legs, s);
  const xs = [0, ...[...new Set(legs.filter((l) => l.kind !== "stock").map((l) => l.strike))].sort((a, b) => a - b)];
  const ys = xs.map(at);
  const slopeAbove = legs.reduce((t, l) => t + (l.kind === "put" ? 0 : sign(l) * unitsOf(l)), 0);
  const flat = (v: number) => Math.abs(v) < 1e-9;

  const breakevens: number[] = [];
  const add = (x: number) => {
    if (x > 0 && !breakevens.some((b) => Math.abs(b - x) < 1e-9)) breakevens.push(x);
  };
  for (let i = 0; i < xs.length; i++) {
    if (flat(ys[i])) add(xs[i]);
    if (i + 1 < xs.length && !flat(ys[i]) && !flat(ys[i + 1]) && Math.sign(ys[i]) !== Math.sign(ys[i + 1])) {
      add(xs[i] + ((xs[i + 1] - xs[i]) * ys[i]) / (ys[i] - ys[i + 1]));
    }
  }
  const lastX = xs[xs.length - 1];
  const lastY = ys[ys.length - 1];
  if (!flat(slopeAbove) && !flat(lastY) && Math.sign(lastY) !== Math.sign(slopeAbove)) add(lastX - lastY / slopeAbove);
  breakevens.sort((a, b) => a - b);

  const hi = Math.max(...ys);
  const lo = Math.min(...ys);
  return ok({
    breakevens,
    maxGain: slopeAbove > 1e-9 ? null : hi,
    maxLoss: slopeAbove < -1e-9 ? null : lo,
    slopeAbove,
  });
}

export interface Greeks {
  /** Dollars per $1 of the price: the shares the position behaves like. */
  delta: number;
  /** Change in delta per $1 of the price. */
  gamma: number;
  /** Dollars per calendar day that passes. */
  theta: number;
  /** Dollars per point (1 %) of volatility. */
  vega: number;
  /** Dollars per point (1 %) of the rate. */
  rho: number;
}

const ZERO: Greeks = { delta: 0, gamma: 0, theta: 0, vega: 0, rho: 0 };

/** One leg's Greeks for the shares it stands for, long or short (stock: delta only). */
export function legGreeks(l: Leg, spot: number, years: number, m: Market): Q<Greeks> {
  const n = sign(l) * unitsOf(l);
  if (l.kind === "stock") return ok({ ...ZERO, delta: n });
  if (!(years > 0)) return fail("invalid_input");
  const v = blackScholes({ type: l.kind, spot, strike: l.strike, years, rate: m.rate, vol: l.vol ?? m.vol, dividendYield: m.dividendYield });
  if (!v.ok) return v;
  const g = v.value;
  return ok({ delta: n * g.delta, gamma: n * g.gamma, theta: n * g.thetaPerDay, vega: n * g.vegaPerPoint, rho: n * g.rhoPerPoint });
}

export function positionGreeks(legs: readonly Leg[], spot: number, years: number, m: Market): Q<{ legs: Greeks[]; total: Greeks }> {
  const c = checkLegs(legs);
  if (!c.ok) return c;
  const out: Greeks[] = [];
  for (const l of legs) {
    const g = legGreeks(l, spot, years, m);
    if (!g.ok) return g;
    out.push(g.value);
  }
  const total = out.reduce((s, g) => ({ delta: s.delta + g.delta, gamma: s.gamma + g.gamma, theta: s.theta + g.theta, vega: s.vega + g.vega, rho: s.rho + g.rho }), ZERO);
  return ok({ legs: out, total });
}

// ---- Rates ---------------------------------------------------------------------------------------

/**
 * A Treasury yield as quoted (bond-equivalent: compounded twice a year) as the continuously
 * compounded rate Black–Scholes takes: r = 2 ln(1 + y / 2).
 */
export function continuousFromBondYield(y: number): Q<number> {
  if (!Number.isFinite(y) || y <= -2) return fail("invalid_input");
  return ok(2 * Math.log(1 + y / 2));
}

/** A yield curve read at `years`: straight between the two nearest maturities, flat beyond the ends. */
export function curveAt(points: readonly { years: number; yield: number }[], years: number): Q<number> {
  const pts = points.filter((p) => Number.isFinite(p.years) && Number.isFinite(p.yield) && p.years > 0).sort((a, b) => a.years - b.years);
  if (pts.length === 0) return fail("empty");
  if (!Number.isFinite(years)) return fail("invalid_input");
  if (years <= pts[0].years) return ok(pts[0].yield);
  for (let i = 1; i < pts.length; i++) {
    if (years <= pts[i].years) {
      const a = pts[i - 1];
      const b = pts[i];
      return ok(a.yield + ((b.yield - a.yield) * (years - a.years)) / (b.years - a.years));
    }
  }
  return ok(pts[pts.length - 1].yield);
}

// ---- Templates -----------------------------------------------------------------------------------

export const TEMPLATES = ["long-call", "long-put", "covered-call", "protective-put", "collar", "bull-call-spread", "bear-put-spread", "straddle", "iron-condor"] as const;
export type TemplateId = (typeof TEMPLATES)[number];
export const isTemplate = (s: string | null | undefined): s is TemplateId => !!s && (TEMPLATES as readonly string[]).includes(s);

/** A strike spacing like the ones listed for a stock at this price. */
export function strikeStep(spot: number): number {
  return spot < 5 ? 0.1 : spot < 25 ? 0.5 : spot < 100 ? 1 : spot < 250 ? 5 : 10;
}

/** The legs of a template around `spot`, without prices (the caller prices them). */
export function templateLegs(id: TemplateId, spot: number): Omit<Leg, "price">[] {
  const step = strikeStep(spot);
  const round = (x: number) => Math.round(Math.round(x / step) * step * 100) / 100;
  const atm = round(spot);
  // At least one strike apart, so a cheap stock's spread never collapses onto one strike.
  const up = (k: number, from = atm) => Math.max(round(spot * (1 + k)), round(from + step));
  const down = (k: number, from = atm) => Math.max(step, Math.min(round(spot * (1 - k)), round(from - step)));
  const opt = (kind: "call" | "put", side: Side, strike: number): Omit<Leg, "price"> => ({ kind, side, quantity: 1, strike });
  const stock: Omit<Leg, "price"> = { kind: "stock", side: "long", quantity: CONTRACT, strike: 0 };
  switch (id) {
    case "long-call":
      return [opt("call", "long", atm)];
    case "long-put":
      return [opt("put", "long", atm)];
    case "covered-call":
      return [stock, opt("call", "short", up(0.05))];
    case "protective-put":
      return [stock, opt("put", "long", down(0.05))];
    case "collar":
      return [stock, opt("put", "long", down(0.05)), opt("call", "short", up(0.05))];
    case "bull-call-spread":
      return [opt("call", "long", atm), opt("call", "short", up(0.05))];
    case "bear-put-spread":
      return [opt("put", "long", atm), opt("put", "short", down(0.05))];
    case "straddle":
      return [opt("call", "long", atm), opt("put", "long", atm)];
    case "iron-condor":
      return [opt("put", "long", down(0.1, down(0.05))), opt("put", "short", down(0.05)), opt("call", "short", up(0.05)), opt("call", "long", up(0.1, up(0.05)))];
  }
}
