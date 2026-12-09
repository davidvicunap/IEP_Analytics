// Stock screener over every listed company's yearly SEC figures (the same inputs and
// formulas as the ratios on each stock page), with factor scores within each SEC industry
// (lib/factors.ts). Pure: rows, filters, presets and sorting. The data comes from
// screenerData.ts; the page keeps the filters in the URL.
import { composite, DEFAULT_WEIGHTS, factorScores, FACTORS, WEIGHT_STEPS, type Factor, type Measure, type PeerGroup, type Weights } from "./factors";
import { frameScores } from "./forensic";
import { applies, businessType, computeRatios, REVENUE_BASED, type BusinessType, type RatioInputs, type RatioKey } from "./ratios";

/** Ratios offered as filters and columns. */
export const SCREEN_RATIOS = ["revenueGrowth", "grossMargin", "operatingMargin", "netMargin", "fcfMargin", "roic", "roe", "debtToEquity", "epsGrowth"] as const;
export type ScreenRatio = (typeof SCREEN_RATIOS)[number];

/** Filters where lower is better are maximums; the rest are minimums. */
export const MAX_FILTERS = new Set<ScreenRatio>(["debtToEquity"]);

/** URL parameter for each ratio (short, so links stay readable). */
export const PARAM: Record<ScreenRatio, string> = {
  revenueGrowth: "rg",
  grossMargin: "gm",
  operatingMargin: "om",
  netMargin: "nm",
  fcfMargin: "fcf",
  roic: "roic",
  roe: "roe",
  debtToEquity: "de",
  epsGrowth: "eg",
};

/** Debt/equity is a plain multiple; everything else is a percentage in the URL and the UI. */
export const isPercent = (k: ScreenRatio) => k !== "debtToEquity";

/** /api/sec/screener response. */
export interface ScreenerPayload {
  year: number;
  updatedAt: string;
  total: number; // companies with SEC figures for the year
  matched: number;
  rows: ScreenHit[]; // first 100 matches, sorted
}

export interface ScreenRow {
  symbol: string;
  name: string;
  cik: number;
  rank: number | null; // position in the SEC list, which is ordered by market value
  sic: number | null;
  industry: string | null;
  type: BusinessType;
  revenue: number | null;
  ratios: Record<ScreenRatio, number | null>;
  /** Quality, growth and financial health: percentiles within the SEC industry (lib/factors.ts). */
  factors: Record<Factor, number | null>;
  /** The condition score, 1–10 within the SEC industry (lib/condition.ts); null without one. */
  condition: number | null;
  /** What's behind them: the companies compared against, each measure's value and its percentile. */
  detail: { group: PeerGroup | null; values: Record<Measure, number | null>; pct: Record<Measure, number | null> };
}

/** A result: the row with its composite for the screen's weights. */
export type ScreenHit = ScreenRow & { composite: number | null };

/** SIC divisions (by 2-digit major group), for a coarse sector filter. */
export const DIVISIONS = ["agriculture", "mining", "construction", "manufacturing", "transport", "wholesale", "retail", "finance", "services", "public"] as const;
export type Division = (typeof DIVISIONS)[number];

export function divisionOf(sic: number | null): Division | null {
  if (!sic) return null;
  const g = Math.floor(sic / 100);
  if (g <= 9) return "agriculture";
  if (g <= 14) return "mining";
  if (g <= 17) return "construction";
  if (g <= 39) return "manufacturing";
  if (g <= 49) return "transport";
  if (g <= 51) return "wholesale";
  if (g <= 59) return "retail";
  if (g <= 67) return "finance";
  if (g <= 89) return "services";
  return "public";
}

const num = (v: number | undefined): v is number => typeof v === "number" && Number.isFinite(v);

/** Free cash flow growth on last year's: empty when last year's was zero or negative (no base). */
export function fcfGrowth(cur: RatioInputs, prior: RatioInputs | null): number | null {
  if (!prior || !num(cur.ocf) || !num(cur.capex) || !num(prior.ocf) || !num(prior.capex)) return null;
  const before = prior.ocf - prior.capex;
  return before > 0 ? (cur.ocf - cur.capex) / before - 1 : null;
}

/**
 * One row per company, before scoring (`scoreRows`). Ratios that don't apply to its business type
 * (e.g. margins for a bank) or rest on an ambiguous revenue figure are left empty, so they never
 * pass a filter. `prior` is the year before's inputs, for Piotroski F and FCF growth.
 */
export function screenRow(
  s: { symbol: string; name: string; cik: number; rank: number | null; sic: number | null; industry: string | null },
  inputs: RatioInputs,
  prior: RatioInputs | null = null,
): ScreenRow {
  const type = businessType(s.sic);
  const all = computeRatios(inputs);
  const ratios = {} as Record<ScreenRatio, number | null>;
  for (const k of SCREEN_RATIOS) {
    const usable = applies(k as RatioKey, type) && !(REVENUE_BASED.has(k as RatioKey) && inputs.revenueAmbiguous);
    const equityBased = (k === "roe" || k === "roic" || k === "debtToEquity") && !(typeof inputs.equity === "number" && inputs.equity > 0);
    ratios[k] = usable && !equityBased ? all[k as RatioKey] : null;
  }
  const { piotroski, altmanZ } = frameScores(inputs, prior, type);
  const values: Record<Measure, number | null> = {
    roic: ratios.roic,
    grossMargin: ratios.grossMargin,
    operatingMargin: ratios.operatingMargin,
    piotroski,
    revenueGrowth: ratios.revenueGrowth,
    epsGrowth: ratios.epsGrowth,
    // Cash flow growth follows the cash flow ratios: not for banks and insurers.
    fcfGrowth: type === "general" || type === "reit" ? fcfGrowth(inputs, prior) : null,
    debtToEquity: ratios.debtToEquity,
    altmanZ,
  };
  const none = { quality: null, growth: null, health: null };
  return {
    ...s,
    type,
    revenue: typeof inputs.revenue === "number" && !inputs.revenueAmbiguous ? inputs.revenue : null,
    ratios,
    factors: none,
    condition: null,
    detail: { group: null, values, pct: Object.fromEntries(Object.keys(values).map((k) => [k, null])) as Record<Measure, number | null> },
  };
}

/** Every row with its factor scores, compared within its SEC industry across the whole universe. */
export function scoreRows(rows: readonly ScreenRow[]): ScreenRow[] {
  const scored = factorScores(rows.map((r) => ({ sic: r.sic, measures: r.detail.values })));
  return rows.map((r, i) => ({ ...r, factors: scored[i].scores, detail: { ...r.detail, group: scored[i].group, pct: scored[i].pct } }));
}

export type Size = "100" | "500" | "1000" | "all";
export const SIZES: Size[] = ["100", "500", "1000", "all"];
export type SortKey = ScreenRatio | Factor | "composite" | "condition" | "revenue" | "rank" | "symbol";

export interface Screen {
  bounds: Partial<Record<ScreenRatio, number>>; // fractions (0.15 = 15 %), or the multiple for debt/equity
  /** Minimum percentile per factor, 0–100. */
  factorMin: Partial<Record<Factor, number>>;
  /** Minimum composite, 0–100. */
  compositeMin: number | null;
  /** Minimum condition score, 1–10. */
  conditionMin: number | null;
  weights: Weights;
  division: Division | null;
  industry: string; // text contained in the SEC industry name
  size: Size;
  sort: SortKey;
  dir: "asc" | "desc";
}

export const EMPTY_SCREEN: Screen = { bounds: {}, factorMin: {}, compositeMin: null, conditionMin: null, weights: DEFAULT_WEIGHTS, division: null, industry: "", size: "1000", sort: "rank", dir: "asc" };

/** URL parameter for each factor's minimum. */
export const FACTOR_PARAM: Record<Factor, string> = { quality: "fq", growth: "fg", health: "fh" };

/** Ready-made screens. Descriptive, not advice: each one is just a set of thresholds. */
export const PRESETS: Record<"leaders" | "quality" | "growth" | "cash" | "balance", Partial<Screen>> = {
  leaders: { compositeMin: 75, sort: "composite", dir: "desc" },
  quality: { bounds: { roic: 0.15, grossMargin: 0.4, debtToEquity: 0.5, fcfMargin: 0.1 }, sort: "roic", dir: "desc" },
  growth: { bounds: { revenueGrowth: 0.15, operatingMargin: 0.1 }, sort: "revenueGrowth", dir: "desc" },
  cash: { bounds: { fcfMargin: 0.2 }, sort: "fcfMargin", dir: "desc" },
  balance: { bounds: { debtToEquity: 0.3, netMargin: 0.05 }, sort: "debtToEquity", dir: "asc" },
};

const SORTS = new Set<SortKey>([...SCREEN_RATIOS, ...FACTORS, "composite", "condition", "revenue", "rank", "symbol"]);

/** Smallest first for size, name and debt; largest first for everything else. */
export const defaultDir = (k: SortKey): "asc" | "desc" => (k === "rank" || k === "symbol" || k === "debtToEquity" ? "asc" : "desc");

/** A whole score from 1 to 10, or null. */
const tenth = (raw: string | null): number | null => {
  if (raw === null || raw.trim() === "") return null;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= 10 ? n : null;
};

const percentile = (raw: string | null): number | null => {
  if (raw === null || raw.trim() === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;
};

/** Reads a screen from URL parameters; anything invalid is ignored. */
export function parseScreen(p: URLSearchParams): Screen {
  const bounds: Screen["bounds"] = {};
  for (const k of SCREEN_RATIOS) {
    const raw = p.get(PARAM[k]);
    if (raw === null || raw.trim() === "") continue;
    const n = Number(raw);
    if (!Number.isFinite(n) || Math.abs(n) > 100_000) continue;
    bounds[k] = isPercent(k) ? n / 100 : n;
  }
  const factorMin: Screen["factorMin"] = {};
  for (const f of FACTORS) {
    const v = percentile(p.get(FACTOR_PARAM[f]));
    if (v !== null) factorMin[f] = v;
  }
  // Weights as "quality-growth-health", each 0 to 3: "2-1-0".
  const w = p.get("w")?.match(/^(\d)-(\d)-(\d)$/);
  const steps = w ? w.slice(1).map(Number) : null;
  const weights = steps && steps.every((x) => (WEIGHT_STEPS as readonly number[]).includes(x)) ? { quality: steps[0], growth: steps[1], health: steps[2] } : DEFAULT_WEIGHTS;
  const division = (DIVISIONS as readonly string[]).includes(p.get("sector") ?? "") ? (p.get("sector") as Division) : null;
  const size = (SIZES as string[]).includes(p.get("size") ?? "") ? (p.get("size") as Size) : EMPTY_SCREEN.size;
  const sort = SORTS.has(p.get("sort") as SortKey) ? (p.get("sort") as SortKey) : EMPTY_SCREEN.sort;
  const dir = p.get("dir") === "desc" ? "desc" : p.get("dir") === "asc" ? "asc" : defaultDir(sort);
  return { bounds, factorMin, compositeMin: percentile(p.get("fc")), conditionMin: tenth(p.get("cs")), weights, division, industry: (p.get("q") ?? "").trim().slice(0, 60), size, sort, dir };
}

const sameWeights = (a: Weights, b: Weights) => FACTORS.every((f) => a[f] === b[f]);

const round = (x: number) => Math.round(x * 1e6) / 1e6;

export function writeScreen(s: Screen): string {
  const p = new URLSearchParams();
  for (const k of SCREEN_RATIOS) {
    const v = s.bounds[k];
    if (v !== undefined) p.set(PARAM[k], String(isPercent(k) ? round(v * 100) : round(v)));
  }
  for (const f of FACTORS) {
    const v = s.factorMin[f];
    if (v !== undefined) p.set(FACTOR_PARAM[f], String(round(v)));
  }
  if (s.compositeMin !== null) p.set("fc", String(round(s.compositeMin)));
  if (s.conditionMin !== null) p.set("cs", String(s.conditionMin));
  if (!sameWeights(s.weights, DEFAULT_WEIGHTS)) p.set("w", FACTORS.map((f) => s.weights[f]).join("-"));
  if (s.division) p.set("sector", s.division);
  if (s.industry) p.set("q", s.industry);
  if (s.size !== EMPTY_SCREEN.size) p.set("size", s.size);
  if (s.sort !== EMPTY_SCREEN.sort) p.set("sort", s.sort);
  if (s.dir !== defaultDir(s.sort)) p.set("dir", s.dir);
  return p.toString();
}

/** Whether a row meets the screen; `comp` is its composite for the screen's weights. */
export function passes(row: ScreenRow, s: Screen, comp: number | null = composite(row.factors, s.weights)): boolean {
  if (s.size !== "all" && (row.rank === null || row.rank >= Number(s.size))) return false; // rank is 0-based: the top 100 are 0–99
  if (s.division && divisionOf(row.sic) !== s.division) return false;
  if (s.industry && !(row.industry ?? "").toLowerCase().includes(s.industry.toLowerCase())) return false;
  for (const k of SCREEN_RATIOS) {
    const bound = s.bounds[k];
    if (bound === undefined) continue;
    const v = row.ratios[k];
    if (v === null) return false; // no figure: it can't be shown to meet the condition
    if (MAX_FILTERS.has(k) ? v > bound : v < bound) return false;
  }
  for (const f of FACTORS) {
    const min = s.factorMin[f];
    if (min === undefined) continue;
    const v = row.factors[f];
    if (v === null || v < min) return false;
  }
  if (s.compositeMin !== null && (comp === null || comp < s.compositeMin)) return false;
  if (s.conditionMin !== null && (row.condition === null || row.condition < s.conditionMin)) return false;
  return true;
}

const byName = new Intl.Collator("en").compare;

/**
 * Matching rows with their composite, sorted; empty values always last. Each row's sort value is
 * read once, and only the rows returned are copied: 7,000 companies filter in a few milliseconds.
 */
export function runScreen(rows: readonly ScreenRow[], s: Screen, limit = 100): { matched: number; rows: ScreenHit[] } {
  const factor = (FACTORS as readonly string[]).includes(s.sort) ? (s.sort as Factor) : null;
  const value = (r: ScreenRow, comp: number | null): number | string | null =>
    s.sort === "symbol"
      ? r.symbol
      : s.sort === "rank"
        ? r.rank
        : s.sort === "revenue"
          ? r.revenue
          : s.sort === "composite"
            ? comp
            : s.sort === "condition"
              ? r.condition
              : factor
              ? r.factors[factor]
              : r.ratios[s.sort as ScreenRatio];
  const hits: { r: ScreenRow; comp: number | null; v: number | string | null }[] = [];
  for (const r of rows) {
    const comp = composite(r.factors, s.weights);
    if (passes(r, s, comp)) hits.push({ r, comp, v: value(r, comp) });
  }
  const sign = s.dir === "asc" ? 1 : -1;
  hits.sort((a, b) => {
    const va = a.v;
    const vb = b.v;
    if (va === null && vb === null) return byName(a.r.symbol, b.r.symbol);
    if (va === null) return 1;
    if (vb === null) return -1;
    const c = typeof va === "string" ? byName(va, vb as string) : (va as number) - (vb as number);
    return c !== 0 ? sign * c : byName(a.r.symbol, b.r.symbol);
  });
  return { matched: hits.length, rows: hits.slice(0, limit).map((h) => ({ ...h.r, composite: h.comp })) };
}
