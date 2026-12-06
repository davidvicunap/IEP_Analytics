// The screener's factor scores: each company's quality, growth and financial health as percentiles
// within its SEC industry, and a composite you weight. Pure: screenerData.ts scores the whole
// universe once per load (lib/screener.ts builds the measures); a request only filters and sorts.
//
// A measure's percentile is the share of the group's values below the company's, ties counting
// half (ratios.ts `percentileRank`), turned round for measures where lower is better (debt to
// equity). A factor is the mean of its measures' percentiles, when at least half of them have
// one; nothing missing is filled in.

export const FACTORS = ["quality", "growth", "health"] as const;
export type Factor = (typeof FACTORS)[number];

export const MEASURES = {
  quality: ["roic", "grossMargin", "operatingMargin", "piotroski"],
  growth: ["revenueGrowth", "epsGrowth", "fcfGrowth"],
  health: ["debtToEquity", "altmanZ"],
} as const satisfies Record<Factor, readonly string[]>;
export type Measure = (typeof MEASURES)[Factor][number];
export const ALL_MEASURES = FACTORS.flatMap((f) => MEASURES[f]) as Measure[];
export const LOWER_IS_BETTER: ReadonlySet<Measure> = new Set<Measure>(["debtToEquity"]);

/** Companies a SIC group needs before its percentiles are used; a smaller industry widens to 3, then 2 digits. */
export const MIN_GROUP = 10;
/** Values a measure needs within the group, or its percentile is left empty. */
export const MIN_VALUES = 5;

/** The companies a score compares against: an SIC code at 4, 3 or 2 digits, and how many there are. */
export interface PeerGroup {
  level: 4 | 3 | 2;
  code: number;
  size: number;
}

export interface FactorInput {
  sic: number | null;
  measures: Record<Measure, number | null>;
}

export interface FactorScores {
  group: PeerGroup | null;
  /** Each measure's percentile in the group, 0–100 with 100 best; null without a value or enough peers. */
  pct: Record<Measure, number | null>;
  scores: Record<Factor, number | null>;
}

const LEVELS = [4, 3, 2] as const;
const codeAt = (sic: number, level: 4 | 3 | 2) => Math.floor(sic / 10 ** (4 - level));
const key = (level: number, code: number) => level * 10_000 + code;

/** The narrowest SIC group around `sic` with at least MIN_GROUP companies. */
export function peerGroup(sic: number | null, sizes: ReadonlyMap<number, number>): PeerGroup | null {
  if (!sic) return null;
  for (const level of LEVELS) {
    const code = codeAt(sic, level);
    const size = sizes.get(key(level, code)) ?? 0;
    if (size >= MIN_GROUP) return { level, code, size };
  }
  return null;
}

/** Percentile of x among sorted values, ties counting half: the same as ratios.ts `percentileRank`, in log time. */
export function rankIn(sorted: readonly number[], x: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (sorted[m] < x) lo = m + 1;
    else hi = m;
  }
  const below = lo;
  hi = sorted.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (sorted[m] <= x) lo = m + 1;
    else hi = m;
  }
  return Math.round(((below + (lo - below) / 2) / sorted.length) * 100);
}

const emptyPct = () => Object.fromEntries(ALL_MEASURES.map((m) => [m, null])) as Record<Measure, number | null>;

/** Each company's percentiles and factor scores, in the order given. */
export function factorScores(rows: readonly FactorInput[]): FactorScores[] {
  const sizes = new Map<number, number>();
  for (const r of rows) {
    if (!r.sic) continue;
    for (const level of LEVELS) {
      const k = key(level, codeAt(r.sic, level));
      sizes.set(k, (sizes.get(k) ?? 0) + 1);
    }
  }
  const groups = rows.map((r) => peerGroup(r.sic, sizes));
  // Every measure's sorted values in every SIC group at each level, built once: a company widened
  // to its 2-digit group is compared with every company in it, whatever their own group.
  const values = new Map<string, number[]>();
  for (const r of rows) {
    if (!r.sic) continue;
    for (const m of ALL_MEASURES) {
      const v = r.measures[m];
      if (v === null || !Number.isFinite(v)) continue;
      for (const level of LEVELS) {
        const k = `${m}:${key(level, codeAt(r.sic, level))}`;
        const list = values.get(k) ?? [];
        list.push(v);
        values.set(k, list);
      }
    }
  }
  for (const list of values.values()) list.sort((a, b) => a - b);

  return rows.map((r, i) => {
    const g = groups[i];
    const pct = emptyPct();
    if (g) {
      for (const m of ALL_MEASURES) {
        const v = r.measures[m];
        const list = values.get(`${m}:${key(g.level, g.code)}`);
        if (v === null || !Number.isFinite(v) || !list || list.length < MIN_VALUES) continue;
        const p = rankIn(list, v);
        pct[m] = LOWER_IS_BETTER.has(m) ? 100 - p : p;
      }
    }
    const scores = {} as Record<Factor, number | null>;
    for (const f of FACTORS) {
      const got = MEASURES[f].map((m) => pct[m]).filter((p): p is number => p !== null);
      scores[f] = got.length >= Math.ceil(MEASURES[f].length / 2) ? got.reduce((s, p) => s + p, 0) / got.length : null;
    }
    return { group: g, pct, scores };
  });
}

export type Weights = Record<Factor, number>;
export const DEFAULT_WEIGHTS: Weights = { quality: 1, growth: 1, health: 1 };
export const WEIGHT_STEPS = [0, 1, 2, 3] as const;

/**
 * The weighted mean of the factor scores. Null when every weight is 0 or a weighted factor has no
 * score: a company isn't ranked on what's missing.
 */
export function composite(scores: Record<Factor, number | null>, w: Weights): number | null {
  let sum = 0;
  let total = 0;
  for (const f of FACTORS) {
    if (!(w[f] > 0)) continue;
    const s = scores[f];
    if (s === null) return null;
    sum += w[f] * s;
    total += w[f];
  }
  return total > 0 ? sum / total : null;
}
