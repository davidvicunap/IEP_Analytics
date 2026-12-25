// The condition score: a company's business condition from its SEC filings, 1–10 against the
// companies in its SEC industry. Six parts, each a decile of the industry (1 = the bottom 10 %,
// 10 = the top 10 %); the headline is the decile of the parts' average. Price is scored apart,
// against the company's own history, and never blended in: a fine business can be expensive.
//
// Every figure comes from SEC frames (the same source for the company and its peers), so the
// comparison is like for like; each one keeps the filing it came from (lib/secFrames.ts). Pure:
// the data is read in conditionData.ts.
import { frameScores } from "./forensic";
import { MIN_GROUP, MIN_VALUES, peerGroup, type PeerGroup } from "./factors";
import { applies, businessType, computeRatios, REVENUE_BASED, type BusinessType, type RatioInputs, type RatioKey } from "./ratios";
import { fcfGrowth } from "./screener";
import { yearBefore } from "./secFrames";

export const PARTS = ["profitability", "growth", "strength", "quality", "shareholders", "direction"] as const;
export type Part = (typeof PARTS)[number];

export const MEASURES = [
  "roic", "operatingMargin", "grossMargin", "fcfMargin", "roe", "roa",
  "revenueGrowth", "revenueCagr2", "epsGrowth", "fcfGrowth", "bookGrowth",
  "debtToEquity", "netDebtToEbitda", "interestCover", "currentRatio", "altmanZ", "equityToAssets",
  "cashConversion", "accruals", "piotroski",
  "dilution", "stockPay", "payoutCover",
  "revenueTrend", "marginTrend", "earningsTrend",
] as const;
export type ConditionMeasure = (typeof MEASURES)[number];

/** Measures where a lower value is better: they are turned round before ranking. */
export const LOWER_BETTER: ReadonlySet<ConditionMeasure> = new Set<ConditionMeasure>(["debtToEquity", "netDebtToEbitda", "accruals", "dilution", "stockPay"]);

type Kind = "general" | "reit" | "financial";
const kindOf = (t: BusinessType): Kind => (t === "bank" || t === "insurance" ? "financial" : t);

/**
 * Which measures make up each part, per kind of business (the same split the ratios use: banks'
 * and insurers' revenue and cash flows aren't comparable with other companies', REITs have no
 * gross margin). An empty list means the part doesn't apply to that kind of business.
 */
export const PART_MEASURES: Record<Kind, Record<Part, ConditionMeasure[]>> = {
  general: {
    profitability: ["roic", "operatingMargin", "grossMargin", "fcfMargin"],
    growth: ["revenueGrowth", "revenueCagr2", "epsGrowth", "fcfGrowth"],
    strength: ["debtToEquity", "netDebtToEbitda", "interestCover", "currentRatio", "altmanZ"],
    quality: ["cashConversion", "accruals", "piotroski"],
    shareholders: ["dilution", "stockPay", "payoutCover"],
    direction: ["revenueTrend", "marginTrend"],
  },
  reit: {
    profitability: ["operatingMargin", "fcfMargin", "roa"],
    growth: ["revenueGrowth", "revenueCagr2", "fcfGrowth"],
    strength: ["debtToEquity", "netDebtToEbitda", "interestCover"],
    quality: ["cashConversion", "accruals"],
    shareholders: ["dilution", "stockPay", "payoutCover"],
    direction: ["revenueTrend", "marginTrend"],
  },
  financial: {
    profitability: ["roe", "roa"],
    growth: ["epsGrowth", "bookGrowth"],
    strength: ["equityToAssets"],
    quality: [],
    shareholders: ["dilution", "payoutCover"],
    direction: ["earningsTrend"],
  },
};

export const partMeasures = (type: BusinessType, part: Part) => PART_MEASURES[kindOf(type)][part];

/** Parts a headline needs (of those that apply): fewer, and the company gets no headline score. */
export const MIN_PARTS = 4;
/** Quarters the direction compares with the same quarters a year before. */
export const DIRECTION_QUARTERS = 4;
/** Of those, how many need a figure in both years. */
export const MIN_MATCHED_QUARTERS = 3;

const num = (v: number | undefined | null): v is number => typeof v === "number" && Number.isFinite(v);

/** Split ratios a share count jumps by: such a jump is a split the SEC data didn't restate, not dilution. */
const SPLITS = [2, 3, 4, 5, 6, 8, 10, 15, 20, 25, 30, 40, 50];
export function looksLikeSplit(ratio: number): boolean {
  if (!(ratio > 0)) return false;
  const r = ratio >= 1 ? ratio : 1 / ratio;
  return r >= 1.8 && SPLITS.some((s) => Math.abs(r - s) / s < 0.03);
}

export interface QuarterFigures {
  revenue?: number;
  operatingIncome?: number;
  netIncome?: number;
  revenueAmbiguous?: number;
}

/** One company's figures: its newest fiscal year, the year before, and its quarters by calendar code. */
export interface ConditionInput {
  cik: number;
  sic: number | null;
  cur: RatioInputs;
  prior: RatioInputs | null;
  quarters?: ReadonlyMap<string, QuarterFigures> | null;
}

/** Direction: the last DIRECTION_QUARTERS quarters up to `last` against the same quarters a year before. */
export function directionMeasures(quarters: ReadonlyMap<string, QuarterFigures> | null | undefined, recent: readonly string[]) {
  const out = { revenueTrend: null as number | null, marginTrend: null as number | null, earningsTrend: null as number | null, matched: 0 };
  if (!quarters || !recent.length) return out;
  let revNow = 0, revBefore = 0, nRev = 0;
  let mRevNow = 0, mRevBefore = 0, opNow = 0, opBefore = 0, nMargin = 0;
  let niNow = 0, niBefore = 0, nNi = 0;
  for (const q of recent) {
    const a = quarters.get(q);
    const b = quarters.get(yearBefore(q));
    if (!a || !b) continue;
    const revOk = num(a.revenue) && num(b.revenue) && !a.revenueAmbiguous && !b.revenueAmbiguous;
    if (revOk) {
      revNow += a.revenue!;
      revBefore += b.revenue!;
      nRev++;
      if (num(a.operatingIncome) && num(b.operatingIncome)) {
        mRevNow += a.revenue!;
        mRevBefore += b.revenue!;
        opNow += a.operatingIncome!;
        opBefore += b.operatingIncome!;
        nMargin++;
      }
    }
    if (num(a.netIncome) && num(b.netIncome)) {
      niNow += a.netIncome!;
      niBefore += b.netIncome!;
      nNi++;
    }
  }
  if (nRev >= MIN_MATCHED_QUARTERS && revBefore > 0) out.revenueTrend = revNow / revBefore - 1;
  if (nMargin >= MIN_MATCHED_QUARTERS && mRevNow > 0 && mRevBefore > 0) out.marginTrend = opNow / mRevNow - opBefore / mRevBefore;
  if (nNi >= MIN_MATCHED_QUARTERS && niBefore !== 0) out.earningsTrend = (niNow - niBefore) / Math.abs(niBefore);
  out.matched = Math.max(nRev, nNi);
  return out;
}

/** Every measure for one company; null where a figure is missing or the measure doesn't apply. */
export function conditionMeasures(i: ConditionInput, recentQuarters: readonly string[] = []): Record<ConditionMeasure, number | null> {
  const type = businessType(i.sic);
  const c = i.cur;
  const p = i.prior;
  const r = computeRatios(c);
  const usable = (k: RatioKey) => {
    if (!applies(k, type) || (REVENUE_BASED.has(k) && c.revenueAmbiguous)) return null;
    if ((k === "roe" || k === "roic" || k === "debtToEquity") && !(num(c.equity) && c.equity > 0)) return null;
    return r[k];
  };
  const { piotroski, altmanZ } = frameScores(c, p, type);
  const fcf = num(c.ocf) && num(c.capex) ? c.ocf - c.capex : null;
  const ebitda = num(c.operatingIncome) && num(c.depreciation) ? c.operatingIncome + c.depreciation : null;
  const netDebt = num(c.longTermDebt) && num(c.cash) ? c.longTermDebt + (c.currentDebt ?? 0) - c.cash : null;
  const rev2 = p?.revenuePrev;
  const shareRatio = num(c.dilutedShares) && num(p?.dilutedShares) && p!.dilutedShares! > 0 ? c.dilutedShares / p!.dilutedShares! : null;
  const payouts = (c.dividendsPaid ?? 0) + (c.buybacks ?? 0);
  const fin = type === "bank" || type === "insurance";
  const dir = directionMeasures(i.quarters, recentQuarters);
  const bvps = (x: RatioInputs | null) => (x && num(x.equity) && x.equity > 0 && num(x.dilutedShares) && x.dilutedShares > 0 ? x.equity / x.dilutedShares : null);
  const bNow = bvps(c);
  const bBefore = bvps(p);
  return {
    roic: usable("roic"),
    operatingMargin: usable("operatingMargin"),
    grossMargin: usable("grossMargin"),
    fcfMargin: usable("fcfMargin"),
    roe: usable("roe"),
    roa: usable("roa"),
    revenueGrowth: usable("revenueGrowth"),
    revenueCagr2: !fin && !c.revenueAmbiguous && num(c.revenue) && num(rev2) && rev2 > 0 && c.revenue >= 0 ? Math.sqrt(c.revenue / rev2) - 1 : null,
    epsGrowth: usable("epsGrowth"),
    fcfGrowth: fin ? null : fcfGrowth(c, p),
    bookGrowth: fin && bNow !== null && bBefore !== null && !looksLikeSplit(shareRatio ?? 1) ? bNow / bBefore - 1 : null,
    debtToEquity: usable("debtToEquity"),
    netDebtToEbitda: !fin && netDebt !== null && ebitda !== null && ebitda > 0 ? netDebt / ebitda : null,
    interestCover: !fin && num(c.operatingIncome) && num(c.interestExpense) && c.interestExpense > 0 ? c.operatingIncome / c.interestExpense : null,
    currentRatio: type === "general" && num(c.currentAssets) && num(c.currentLiabilities) && c.currentLiabilities > 0 ? c.currentAssets / c.currentLiabilities : null,
    altmanZ: type === "general" ? altmanZ : null,
    equityToAssets: usable("equityToAssets"),
    cashConversion: !fin && num(c.ocf) && num(c.netIncome) && c.netIncome > 0 ? c.ocf / c.netIncome : null,
    accruals: !fin && num(c.netIncome) && num(c.ocf) && num(c.assets) && num(c.assetsPrev) && c.assets + c.assetsPrev > 0 ? (c.netIncome - c.ocf) / ((c.assets + c.assetsPrev) / 2) : null,
    piotroski: type === "general" ? piotroski : null,
    dilution: shareRatio !== null && !looksLikeSplit(shareRatio) ? shareRatio - 1 : null,
    stockPay: !fin && num(c.stockComp) && num(c.revenue) && c.revenue > 0 && !c.revenueAmbiguous ? c.stockComp / c.revenue : null,
    payoutCover: payouts > 0 ? (fin ? (num(c.netIncome) ? c.netIncome / payouts : null) : fcf !== null ? fcf / payouts : null) : null,
    revenueTrend: fin ? null : dir.revenueTrend,
    marginTrend: fin ? null : dir.marginTrend,
    earningsTrend: fin ? dir.earningsTrend : null,
  };
}

// ---- Ranking ------------------------------------------------------------------------------------

/** Share of `sorted` below x, ties counting half (x is one of them): 0 to 1. */
export function shareBelow(sorted: readonly number[], x: number): number {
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
  return sorted.length ? (below + (lo - below) / 2) / sorted.length : 0;
}

/** The tenth a share falls in: 1 for the bottom 10 %, 10 for the top 10 %. */
export const decileOf = (share: number) => Math.min(10, Math.max(1, Math.floor(share * 10) + 1));

export function median(sorted: readonly number[]): number | null {
  if (!sorted.length) return null;
  const m = sorted.length >> 1;
  return sorted.length % 2 ? sorted[m] : (sorted[m - 1] + sorted[m]) / 2;
}

export interface MeasureResult {
  value: number | null;
  /** 0–100 within the group, 100 best (lower-is-better measures turned round). */
  pct: number | null;
  decile: number | null;
}

export interface PartResult {
  /** The part has measures for this kind of business. */
  applies: boolean;
  /** 0–100: the part's standing in the group (the decile comes from it). */
  pct: number | null;
  score: number | null;
  measures: Partial<Record<ConditionMeasure, MeasureResult>>;
}

export interface ConditionResult {
  cik: number;
  type: BusinessType;
  group: PeerGroup | null;
  /** 1–10, null when fewer than MIN_PARTS parts could be scored or the industry is too small. */
  score: number | null;
  /** 1 = best in the group; among the companies with a score. */
  rank: number | null;
  /** Companies in the group with a score. */
  scored: number;
  /** Share of the other scored companies below this one, 0–1 (ties half). */
  betterThan: number | null;
  parts: Record<Part, PartResult>;
}

export interface ConditionUniverse {
  results: ConditionResult[];
  /** Sorted values per measure and group key, for medians in the evidence. */
  values: Map<string, number[]>;
  quarters: readonly string[];
}

const groupKey = (g: PeerGroup) => g.level * 10_000 + g.code;
const LEVELS = [4, 3, 2] as const;
const codeAt = (sic: number, level: 4 | 3 | 2) => Math.floor(sic / 10 ** (4 - level));

function push(map: Map<string, number[]>, k: string, v: number) {
  const list = map.get(k);
  if (list) list.push(v);
  else map.set(k, [v]);
}

/**
 * Scores every company within its industry group: the narrowest SIC level (4, 3 or 2 digits) with
 * at least MIN_GROUP companies, as the screener's factors (lib/factors.ts). `recentQuarters` are the
 * DIRECTION_QUARTERS calendar quarters the direction reads, oldest first.
 */
export function scoreUniverse(rows: readonly ConditionInput[], recentQuarters: readonly string[] = []): ConditionUniverse {
  const sizes = new Map<number, number>();
  for (const r of rows) {
    if (!r.sic) continue;
    for (const level of LEVELS) {
      const k = level * 10_000 + codeAt(r.sic, level);
      sizes.set(k, (sizes.get(k) ?? 0) + 1);
    }
  }
  const groups = rows.map((r) => peerGroup(r.sic, sizes));
  const types = rows.map((r) => businessType(r.sic));
  const measures = rows.map((r) => conditionMeasures(r, recentQuarters));

  // Each measure's values per group, at every level a company can be compared at (a company
  // widened to its 2-digit group is ranked against everyone in it).
  const values = new Map<string, number[]>();
  rows.forEach((r, i) => {
    if (!r.sic) return;
    for (const m of MEASURES) {
      const v = measures[i][m];
      if (v === null || !Number.isFinite(v)) continue;
      for (const level of LEVELS) push(values, `${m}:${level * 10_000 + codeAt(r.sic, level)}`, v);
    }
  });
  for (const list of values.values()) list.sort((a, b) => a - b);

  // Measures → part standings (mean percentile, when at least half the part's measures have one).
  const partPct = rows.map((_, i) => {
    const g = groups[i];
    const out = {} as Record<Part, { pct: number | null; measures: Partial<Record<ConditionMeasure, MeasureResult>> }>;
    for (const part of PARTS) {
      const list = partMeasures(types[i], part);
      const ms: Partial<Record<ConditionMeasure, MeasureResult>> = {};
      const pcts: number[] = [];
      for (const m of list) {
        const v = measures[i][m];
        const sorted = g ? values.get(`${m}:${groupKey(g)}`) : undefined;
        if (v === null || !Number.isFinite(v) || !sorted || sorted.length < MIN_VALUES) {
          ms[m] = { value: v !== null && Number.isFinite(v) ? v : null, pct: null, decile: null };
          continue;
        }
        const s = shareBelow(sorted, v);
        const share = LOWER_BETTER.has(m) ? 1 - s : s;
        ms[m] = { value: v, pct: share * 100, decile: decileOf(share) };
        pcts.push(share * 100);
      }
      out[part] = { pct: list.length && pcts.length >= Math.ceil(list.length / 2) ? pcts.reduce((a, b) => a + b, 0) / pcts.length : null, measures: ms };
    }
    return out;
  });

  // Part standings → each part's decile within the group (ranked again, so a 7 means the 7th tenth).
  const partValues = new Map<string, number[]>();
  rows.forEach((_, i) => {
    const g = groups[i];
    if (!g) return;
    for (const part of PARTS) {
      const v = partPct[i][part].pct;
      if (v !== null) push(partValues, `${part}:${groupKey(g)}`, v);
    }
  });
  for (const list of partValues.values()) list.sort((a, b) => a - b);

  const parts = rows.map((_, i) => {
    const g = groups[i];
    const out = {} as Record<Part, PartResult>;
    for (const part of PARTS) {
      const v = partPct[i][part].pct;
      const sorted = g ? partValues.get(`${part}:${groupKey(g)}`) : undefined;
      const share = v !== null && sorted && sorted.length >= MIN_VALUES ? shareBelow(sorted, v) : null;
      out[part] = {
        applies: partMeasures(types[i], part).length > 0,
        pct: share === null ? null : share * 100,
        score: share === null ? null : decileOf(share),
        measures: partPct[i][part].measures,
      };
    }
    return out;
  });

  // The headline: the parts' average standing, ranked within the group.
  const composite = parts.map((p, i) => {
    const got = PARTS.map((k) => p[k].pct).filter((x): x is number => x !== null);
    const need = Math.min(MIN_PARTS, PARTS.filter((k) => p[k].applies).length);
    return groups[i] && got.length >= need && got.length > 0 ? got.reduce((a, b) => a + b, 0) / got.length : null;
  });
  const compByGroup = new Map<number, number[]>();
  rows.forEach((_, i) => {
    const c = composite[i];
    const g = groups[i];
    if (c === null || !g) return;
    const list = compByGroup.get(groupKey(g)) ?? [];
    list.push(c);
    compByGroup.set(groupKey(g), list);
  });
  for (const list of compByGroup.values()) list.sort((a, b) => a - b);

  const results: ConditionResult[] = rows.map((r, i) => {
    const g = groups[i];
    const c = composite[i];
    const sorted = g ? compByGroup.get(groupKey(g)) : undefined;
    let score: number | null = null;
    let rank: number | null = null;
    let betterThan: number | null = null;
    if (c !== null && sorted && sorted.length >= MIN_VALUES) {
      score = decileOf(shareBelow(sorted, c));
      rank = 1 + sorted.filter((x) => x > c).length;
      const below = sorted.filter((x) => x < c).length;
      const ties = sorted.filter((x) => x === c).length - 1;
      betterThan = sorted.length > 1 ? (below + ties / 2) / (sorted.length - 1) : null;
    }
    return { cik: r.cik, type: types[i], group: g, score, rank, scored: sorted?.length ?? 0, betterThan, parts: parts[i] };
  });
  return { results, values, quarters: recentQuarters };
}

/** The group median of a measure (null without enough values). */
export function groupMedian(u: ConditionUniverse, m: ConditionMeasure, g: PeerGroup | null): { median: number | null; n: number } {
  const sorted = g ? u.values.get(`${m}:${groupKey(g)}`) : undefined;
  return sorted && sorted.length >= MIN_VALUES ? { median: median(sorted), n: sorted.length } : { median: null, n: sorted?.length ?? 0 };
}

export { MIN_GROUP };

// ---- History and its changes --------------------------------------------------------------------

export interface Snapshot {
  at: string;
  score: number | null;
  parts: Record<string, { score: number | null; measures: Record<string, number | null> }>;
  filing: { accn: string; end: string } | null;
  basis: { year: number; quarter: string | null; method?: number };
}

/**
 * The version of the way the score is measured, kept with every snapshot. Two snapshots measured
 * differently can't say what a filing changed, so a new version starts the history again.
 * 2 (Dec 2026): each company's newest fiscal year, with balances from its own year end; before, one
 * calendar year for everyone, with balances at December 31.
 */
export const METHOD = 2;

/** What a stored snapshot keeps of a result: each part's decile and its measures' deciles. */
export function snapshotParts(r: ConditionResult): Snapshot["parts"] {
  const out: Snapshot["parts"] = {};
  for (const part of PARTS) {
    if (!r.parts[part].applies) continue;
    const measures: Record<string, number | null> = {};
    for (const [m, v] of Object.entries(r.parts[part].measures)) measures[m] = v?.decile ?? null;
    out[part] = { score: r.parts[part].score, measures };
  }
  return out;
}

/** Whether a new snapshot says anything the last one didn't (score, a part, a measure, or the filing). */
export function changed(prev: Omit<Snapshot, "at"> | null, next: Omit<Snapshot, "at">): boolean {
  if (!prev) return true;
  if (prev.score !== next.score) return true;
  if ((prev.filing?.accn ?? null) !== (next.filing?.accn ?? null)) return true;
  if (prev.basis.year !== next.basis.year || prev.basis.quarter !== next.basis.quarter || prev.basis.method !== next.basis.method) return true;
  return !sameParts(prev.parts, next.parts);
}

/** Part by part and measure by measure, whatever the key order (jsonb doesn't keep it). */
function sameParts(a: Snapshot["parts"], b: Snapshot["parts"]): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    const pa = a[k];
    const pb = b[k];
    if (!pa || !pb || pa.score !== pb.score) return false;
    const ms = new Set([...Object.keys(pa.measures), ...Object.keys(pb.measures)]);
    for (const m of ms) if ((pa.measures[m] ?? null) !== (pb.measures[m] ?? null)) return false;
  }
  return true;
}

export interface ChangeExplanation {
  from: number | null;
  to: number | null;
  /** own_filing: a new filing of the company's own moved its figures; peers: its figures stayed and the industry's moved. */
  cause: "own_filing" | "peers";
  filing: { accn: string; end: string } | null;
  /** The part that moved most, and within it the measure that moved most. */
  driver: { part: string; from: number | null; to: number | null; measure: string | null; mFrom: number | null; mTo: number | null } | null;
}

/** Why the score moved between two snapshots (or null when it didn't). */
export function explainChange(prev: Snapshot, next: Snapshot): ChangeExplanation | null {
  if (prev.score === next.score) return null;
  const own = (prev.filing?.accn ?? null) !== (next.filing?.accn ?? null);
  const up = (next.score ?? 0) > (prev.score ?? 0);
  let driver: ChangeExplanation["driver"] = null;
  let best = 0;
  for (const part of Object.keys({ ...prev.parts, ...next.parts })) {
    const a = prev.parts[part]?.score ?? null;
    const b = next.parts[part]?.score ?? null;
    if (a === null || b === null) continue;
    const d = b - a;
    // The part that moved most in the score's direction.
    if ((up ? d : -d) > best) {
      best = up ? d : -d;
      let measure: string | null = null;
      let mFrom: number | null = null;
      let mTo: number | null = null;
      let mBest = 0;
      const ma = prev.parts[part]?.measures ?? {};
      const mb = next.parts[part]?.measures ?? {};
      for (const m of Object.keys({ ...ma, ...mb })) {
        const x = ma[m] ?? null;
        const y = mb[m] ?? null;
        if (x === null || y === null) continue;
        const dm = up ? y - x : x - y;
        if (dm > mBest) {
          mBest = dm;
          measure = m;
          mFrom = x;
          mTo = y;
        }
      }
      driver = { part, from: a, to: b, measure, mFrom, mTo };
    }
  }
  return { from: prev.score, to: next.score, cause: own ? "own_filing" : "peers", filing: own ? next.filing : null, driver };
}

/** The newest filing behind a company's own figures: the latest period end, then the accession. */
export function newestFiling(sources: readonly ({ a: string; e: string } | undefined)[]): { accn: string; end: string } | null {
  let best: { accn: string; end: string } | null = null;
  for (const s of sources) {
    if (!s) continue;
    if (!best || s.e > best.end || (s.e === best.end && s.a > best.accn)) best = { accn: s.a, end: s.e };
  }
  return best;
}

// ---- Price, apart ---------------------------------------------------------------------------------

/**
 * Price against the company's own history, 1–10: where today's multiple sits among its own past
 * readings. 1 = the cheapest tenth of its history, 10 = the dearest. `percentile` is today's
 * multiple's percentile in its history (0–100, higher multiple = higher); yields run the other way.
 */
export function priceScore(percentile: number, higherIsCheaper: boolean): number {
  const p = higherIsCheaper ? 100 - percentile : percentile;
  return decileOf(p / 100);
}

// ---- Track record ---------------------------------------------------------------------------------

export const OUTCOMES = ["revenueGrowth", "loss", "marginChange"] as const;
export type Outcome = (typeof OUTCOMES)[number];

export interface TrackBucket {
  score: number;
  companies: number;
  /** Median revenue growth the next year (companies with comparable revenue). */
  revenueGrowth: number | null;
  /** Share that reported a net loss the next year. */
  loss: number | null;
  /** Median change in operating margin the next year, in fractions (0.01 = one point). */
  marginChange: number | null;
}

/** A bucket needs this many companies before its figures are shown. */
export const MIN_BUCKET = 20;

/**
 * How companies with each score fared a year later, on the fundamentals (never the share price):
 * scores from year t's filings (without direction: quarters aren't kept that far back), outcomes
 * from year t+1's. `years` holds the scored companies of each year t and their figures for t+1.
 */
export function trackRecord(years: { scored: { score: number; type: BusinessType; cur: RatioInputs; next: RatioInputs }[] }[]): TrackBucket[] {
  const by = new Map<number, { growth: number[]; loss: number[]; margin: number[]; n: number }>();
  for (const y of years) {
    for (const s of y.scored) {
      const b = by.get(s.score) ?? { growth: [], loss: [], margin: [], n: 0 };
      b.n++;
      const fin = s.type === "bank" || s.type === "insurance";
      const { cur, next } = s;
      if (!fin && !cur.revenueAmbiguous && !next.revenueAmbiguous && num(cur.revenue) && cur.revenue > 0 && num(next.revenue)) b.growth.push(next.revenue / cur.revenue - 1);
      if (num(next.netIncome)) b.loss.push(next.netIncome < 0 ? 1 : 0);
      if (!fin && num(cur.revenue) && cur.revenue > 0 && num(next.revenue) && next.revenue > 0 && num(cur.operatingIncome) && num(next.operatingIncome)) {
        b.margin.push(next.operatingIncome / next.revenue - cur.operatingIncome / cur.revenue);
      }
      by.set(s.score, b);
    }
  }
  const out: TrackBucket[] = [];
  for (let score = 1; score <= 10; score++) {
    const b = by.get(score);
    const sortNum = (xs: number[]) => [...xs].sort((a, c) => a - c);
    out.push({
      score,
      companies: b?.n ?? 0,
      revenueGrowth: b && b.growth.length >= MIN_BUCKET ? median(sortNum(b.growth)) : null,
      loss: b && b.loss.length >= MIN_BUCKET ? b.loss.reduce((a, c) => a + c, 0) / b.loss.length : null,
      marginChange: b && b.margin.length >= MIN_BUCKET ? median(sortNum(b.margin)) : null,
    });
  }
  return out;
}

// ---- Evidence: the figures behind each measure ----------------------------------------------------

/** A figure a measure reads: an input of the reference year, of the year before, or of the quarters. */
export type InputRef = { from: "cur" | "prior" | "quarters"; input: string };
const cur = (...inputs: string[]): InputRef[] => inputs.map((input) => ({ from: "cur", input }));
const pri = (...inputs: string[]): InputRef[] => inputs.map((input) => ({ from: "prior", input }));
const qtr = (...inputs: string[]): InputRef[] => inputs.map((input) => ({ from: "quarters", input }));

export const MEASURE_INPUTS: Record<ConditionMeasure, InputRef[]> = {
  roic: cur("operatingIncome", "equity", "longTermDebt"),
  operatingMargin: cur("operatingIncome", "revenue"),
  grossMargin: cur("grossProfit", "costOfRevenue", "revenue"),
  fcfMargin: cur("ocf", "capex", "revenue"),
  roe: cur("netIncome", "equity"),
  roa: cur("netIncome", "assets"),
  revenueGrowth: cur("revenue", "revenuePrev"),
  revenueCagr2: [...cur("revenue"), ...pri("revenuePrev")],
  epsGrowth: cur("eps", "epsPrev"),
  fcfGrowth: [...cur("ocf", "capex"), ...pri("ocf", "capex")],
  bookGrowth: [...cur("equity", "dilutedShares"), ...pri("equity", "dilutedShares")],
  debtToEquity: cur("longTermDebt", "equity"),
  netDebtToEbitda: cur("longTermDebt", "currentDebt", "cash", "operatingIncome", "depreciation"),
  interestCover: cur("operatingIncome", "interestExpense"),
  currentRatio: cur("currentAssets", "currentLiabilities"),
  altmanZ: cur("currentAssets", "currentLiabilities", "retainedEarnings", "operatingIncome", "equity", "totalLiabilities", "assets"),
  equityToAssets: cur("equity", "assets"),
  cashConversion: cur("ocf", "netIncome"),
  accruals: cur("netIncome", "ocf", "assets", "assetsPrev"),
  piotroski: [...cur("netIncome", "ocf", "assets", "longTermDebt", "currentAssets", "currentLiabilities", "dilutedShares", "grossProfit", "revenue"), ...pri("netIncome", "ocf", "assets", "longTermDebt", "dilutedShares")],
  dilution: [...cur("dilutedShares"), ...pri("dilutedShares")],
  stockPay: cur("stockComp", "revenue"),
  payoutCover: cur("ocf", "capex", "netIncome", "dividendsPaid", "buybacks"),
  revenueTrend: qtr("revenue"),
  marginTrend: qtr("revenue", "operatingIncome"),
  earningsTrend: qtr("netIncome"),
};
