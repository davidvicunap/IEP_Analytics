// A range of outcomes from past returns: bootstrap paths that draw each day's return at random
// from the days observed (with replacement), so the shape of real days (fat tails, skew) is kept
// but their order is not. Seeded, so the same returns always give the same answer. Not a
// forecast: it assumes the future draws from the same days as the past.
import { allFinite, fail, ok, type Q } from "./result";

/** mulberry32: a small seeded generator, uniform in [0, 1). */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface BootstrapOptions {
  paths?: number;
  /** Periods ahead (252 trading days is a year). */
  horizon?: number;
  /** Periods between the checkpoints the bands are read at (the horizon is always one). */
  every?: number;
  /** Losses (as positive fractions) to give the chance of at the horizon. */
  losses?: readonly number[];
  seed?: number;
}

export interface Band {
  /** Periods from now. */
  step: number;
  /** Growth of 1 across the paths at this step: 5th, 50th and 95th percentiles. */
  p5: number;
  p50: number;
  p95: number;
}

export interface Bootstrap {
  paths: number;
  horizon: number;
  bands: Band[];
  /** The share of paths that end below 1 − loss. */
  lossChances: { loss: number; chance: number }[];
}

/** The value at a fraction of a sorted array, interpolated between neighbours (type 7). */
function at(sorted: Float64Array, p: number): number {
  const h = (sorted.length - 1) * p;
  const lo = Math.floor(h);
  const hi = Math.min(lo + 1, sorted.length - 1);
  return sorted[lo] + (h - lo) * (sorted[hi] - sorted[lo]);
}

export function bootstrapGrowth(rs: readonly number[], o: BootstrapOptions = {}): Q<Bootstrap> {
  const paths = o.paths ?? 5000;
  const horizon = o.horizon ?? 252;
  const every = o.every ?? 21;
  const losses = o.losses ?? [0, 0.1, 0.2, 0.3];
  if (rs.length === 0) return fail("empty");
  if (!allFinite(rs) || rs.some((r) => r < -1)) return fail("invalid_input");
  if (![paths, horizon, every].every((n) => Number.isInteger(n) && n >= 1) || losses.some((l) => !(l >= 0 && l < 1))) return fail("invalid_input");
  if (rs.length < 20) return fail("too_short");

  const steps: number[] = [];
  for (let s = every; s < horizon; s += every) steps.push(s);
  steps.push(horizon);
  const at_ = steps.map(() => new Float64Array(paths));
  const draw = seeded(o.seed ?? 1);
  const n = rs.length;
  for (let p = 0; p < paths; p++) {
    let g = 1;
    let k = 0;
    for (let s = 1; s <= horizon; s++) {
      g *= 1 + rs[Math.floor(draw() * n)];
      if (s === steps[k]) at_[k++][p] = g;
    }
  }
  const bands = steps.map((step, i) => {
    const sorted = at_[i].sort();
    return { step, p5: at(sorted, 0.05), p50: at(sorted, 0.5), p95: at(sorted, 0.95) };
  });
  const end = at_[at_.length - 1];
  const lossChances = losses.map((loss) => ({ loss, chance: end.reduce((c, g) => c + (g < 1 - loss ? 1 : 0), 0) / paths }));
  return ok({ paths, horizon, bands, lossChances });
}
