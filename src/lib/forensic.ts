// Three classic scores from a company's SEC annual statements, for its last five fiscal years.
// Each one shows its parts and the figures behind them; a missing figure means "can't compute:
// missing X", never a zero. Pure: scoresData.ts loads the statements (and, for the original
// Altman Z, the share price at each fiscal year end).
//
//  - Piotroski F (0–9): J. D. Piotroski (2000), "Value Investing: The Use of Historical Financial
//    Statement Information to Separate Winners from Losers", Journal of Accounting Research 38,
//    1–41. Nine signals scored 1 or 0.
//  - Altman Z: E. I. Altman (1968), "Financial Ratios, Discriminant Analysis and the Prediction
//    of Corporate Bankruptcy", Journal of Finance 23(4), 589–609, for manufacturers;
//    Z″ (Altman, Hartzell and Peck 1995; Altman 2000, "Predicting Financial Distress of
//    Companies: Revisiting the Z-Score and ZETA Models") for everyone else.
//  - Beneish M: M. D. Beneish (1999), "The Detection of Earnings Manipulation", Financial
//    Analysts Journal 55(5), 24–36. The eight-variable model and its −1.78 cut-off.
import type { BusinessType, RatioInputs } from "./ratios";
import type { Cell, LineKey, Period, SharesHistory, StatementSet } from "./secFinancials";
import type { Candle } from "./types";
import { adjustedShares, sharesAt } from "./valuation";

export const SCORE_YEARS = 5;

/** A figure a score reads: a statement line, or the stock's market value (shares × price). */
export type InputKey = LineKey | "marketValue";

/** One part of a score: its value, its points or weight, and what it lacked. */
export interface Part {
  key: string;
  value: number | null;
  /** Piotroski: the signal's point (1 or 0). */
  point?: 0 | 1;
  /** Altman and Beneish: the coefficient it's multiplied by. */
  weight?: number;
  /** The figures it couldn't find (empty when computed). */
  missing: InputKey[];
  /** A ratio over a zero or negative base. */
  undefinedBase?: boolean;
  /** Figures worked out from others because the filing doesn't tag them (total liabilities = total assets − equity). */
  derived?: InputKey[];
}

export interface YearScore {
  label: string;
  end: string;
  /** The 10-K the year comes from. */
  filing: { accn: string; form: string | null; filed: string | null } | null;
  /** Null: at least one part couldn't be computed. */
  value: number | null;
  parts: Part[];
  /** Every figure missing for this year, once. */
  missing: InputKey[];
  /** Altman: where the score falls. Beneish: above the −1.78 cut-off or not. */
  zone?: "safe" | "grey" | "distress" | "flag" | "clear";
}

export type NotApplicable = { applies: false; reason: "financial" | "noYears" };
export type ScoreSet<E = object> = ({ applies: true; years: YearScore[] } & E) | NotApplicable;

export interface ForensicScores {
  piotroski: ScoreSet;
  altman: ScoreSet<{ model: "z" | "z2" }>;
  beneish: ScoreSet;
}

// ---- Coefficients, as published ---------------------------------------------------------------

/** Altman (1968): Z = 1.2·X1 + 1.4·X2 + 3.3·X3 + 0.6·X4 + 1.0·X5 (X5 is sales ÷ assets). */
export const ALTMAN_Z = { x1: 1.2, x2: 1.4, x3: 3.3, x4: 0.6, x5: 1.0, safe: 2.99, distress: 1.81 } as const;
/** Altman Z″: 6.56·X1 + 3.26·X2 + 6.72·X3 + 1.05·X4 (X4 on book equity, no sales term). */
export const ALTMAN_Z2 = { x1: 6.56, x2: 3.26, x3: 6.72, x4: 1.05, safe: 2.6, distress: 1.1 } as const;
/** Beneish (1999), eight-variable model. */
export const BENEISH = {
  intercept: -4.84,
  dsri: 0.92,
  gmi: 0.528,
  aqi: 0.404,
  sgi: 0.892,
  depi: 0.115,
  sgai: -0.172,
  tata: 4.679,
  lvgi: -0.327,
  cutoff: -1.78,
} as const;

/** SIC codes 2000–3999: the manufacturers the original Z was estimated on. */
export const isManufacturer = (sic: number | null | undefined) => !!sic && sic >= 2000 && sic <= 3999;

// ---- Reading the statements -------------------------------------------------------------------

const DAY = 86_400_000;
const yearApart = (a: string, b: string) => Math.abs((Date.parse(b) - Date.parse(a)) / DAY - 365) <= 20;

/** Figures by year index, recording what's missing. */
class Reader {
  missing = new Set<InputKey>();
  derived = new Set<InputKey>();
  constructor(
    private set: StatementSet,
    private market: (end: string) => number | null,
  ) {}
  get(k: LineKey, i: number): number | null {
    const v = i >= 0 ? (this.set.lines[k]?.[i]?.value ?? null) : null;
    if (v === null) this.missing.add(k);
    return v;
  }
  /** Gross profit as reported, or revenue − cost of revenue. */
  gross(i: number): number | null {
    const gp = this.set.lines.grossProfit?.[i]?.value ?? null;
    if (gp !== null) return gp;
    const rev = this.set.lines.revenue?.[i]?.value ?? null;
    const cogs = this.set.lines.costOfRevenue?.[i]?.value ?? null;
    if (rev !== null && cogs !== null) return rev - cogs;
    this.missing.add(rev === null ? "revenue" : "grossProfit");
    return null;
  }
  /**
   * Total liabilities as tagged, or total assets − shareholders' equity when the filer only
   * tags "total liabilities and equity" (Oracle). Minority interests then count as liabilities.
   */
  liabilities(i: number): number | null {
    const tl = this.set.lines.totalLiabilities?.[i]?.value ?? null;
    if (tl !== null) return tl;
    const ta = this.set.lines.totalAssets?.[i]?.value ?? null;
    const eq = this.set.lines.equity?.[i]?.value ?? null;
    if (ta !== null && eq !== null) {
      this.derived.add("totalLiabilities");
      return ta - eq;
    }
    this.missing.add("totalLiabilities");
    return null;
  }
  marketValue(i: number): number | null {
    const v = this.market(this.set.periods[i].end);
    if (v === null) this.missing.add("marketValue");
    return v;
  }
  /** Runs `f`, returning its value and the figures it couldn't find. */
  part(key: string, f: () => number | null, extra: Omit<Part, "key" | "value" | "missing"> = {}): Part {
    const before = new Set(this.missing);
    this.missing.clear();
    this.derived.clear();
    let undefinedBase = false;
    let value: number | null = null;
    try {
      value = f();
    } catch (e) {
      if (e !== UNDEFINED) throw e;
      undefinedBase = true;
    }
    const missing = [...this.missing];
    const derived = [...this.derived];
    for (const m of before) this.missing.add(m);
    if (missing.length) value = null;
    return {
      key,
      value: value !== null && Number.isFinite(value) ? value : null,
      missing,
      ...(undefinedBase ? { undefinedBase } : {}),
      ...(derived.length ? { derived } : {}),
      ...extra,
    };
  }
}

const UNDEFINED = Symbol("undefined base");
/** a ÷ b, refusing a zero or negative base (the ratio means nothing there). */
function ratio(a: number | null, b: number | null): number | null {
  if (a === null || b === null) return null;
  if (!(b > 0)) throw UNDEFINED;
  return a / b;
}
const all = (...v: (number | null)[]) => v.every((x) => x !== null);

function filingOf(p: Period): YearScore["filing"] {
  return p.accn ? { accn: p.accn, form: p.form ?? null, filed: p.filed ?? null } : null;
}

/** Indexes of the last SCORE_YEARS fiscal years that have `back` consecutive years before them. */
function scoredYears(a: StatementSet, back: number): number[] {
  const out: number[] = [];
  for (let i = a.periods.length - 1; i >= 0 && out.length < SCORE_YEARS; i--) out.unshift(i);
  return out.filter((i) => {
    for (let k = 1; k <= back; k++) if (i - k < 0 || !yearApart(a.periods[i - k].end, a.periods[i - k + 1].end)) return false;
    return true;
  });
}

function year(a: StatementSet, i: number, parts: Part[], score: (p: Part[]) => number, zone?: (v: number) => YearScore["zone"]): YearScore {
  const p = a.periods[i];
  const missing = [...new Set(parts.flatMap((x) => x.missing))];
  const ok = parts.every((x) => x.value !== null);
  const value = ok ? score(parts) : null;
  return { label: p.label, end: p.end, filing: filingOf(p), value, parts, missing, ...(value !== null && zone ? { zone: zone(value) } : {}) };
}

// ---- Piotroski F ------------------------------------------------------------------------------

export const PIOTROSKI_SIGNALS = ["roa", "cfo", "deltaRoa", "accrual", "deltaLeverage", "deltaLiquidity", "noDilution", "deltaMargin", "deltaTurnover"] as const;

/**
 * The nine signals for year i (needs the two years before it), each shown with the measure it
 * reads. ROA, cash flow, accruals and asset turnover are scaled by total assets at the start of
 * the year; leverage is long-term debt over average total assets. "No new shares" uses the
 * diluted weighted average share count (split-adjusted), not the cash raised from issuing
 * stock, which the SEC data we read doesn't carry.
 */
function piotroskiYear(a: StatementSet, i: number, r: Reader): YearScore {
  const roaAt = (j: number) => ratio(r.get("netIncome", j), r.get("totalAssets", j - 1));
  const levAt = (j: number) => {
    const ta = r.get("totalAssets", j);
    const prev = r.get("totalAssets", j - 1);
    const ltd = r.get("longTermDebt", j);
    return all(ta, prev, ltd) ? ratio(ltd, (ta! + prev!) / 2) : null;
  };
  const crAt = (j: number) => ratio(r.get("currentAssets", j), r.get("currentLiabilities", j));
  const gmAt = (j: number) => ratio(r.gross(j), r.get("revenue", j));
  const turnAt = (j: number) => ratio(r.get("revenue", j), r.get("totalAssets", j - 1));
  const diff = (now: number | null, before: number | null) => (all(now, before) ? now! - before! : null);

  /** A signal: its measure, and whether that measure earns the point. */
  const signal = (key: (typeof PIOTROSKI_SIGNALS)[number], measure: () => number | null, earns: (m: number) => boolean): Part => {
    const p = r.part(key, measure);
    return p.value === null ? p : { ...p, point: earns(p.value) ? 1 : 0 };
  };
  const parts = [
    signal("roa", () => roaAt(i), (m) => m > 0),
    signal("cfo", () => ratio(r.get("operatingCashFlow", i), r.get("totalAssets", i - 1)), (m) => m > 0),
    signal("deltaRoa", () => diff(roaAt(i), roaAt(i - 1)), (m) => m > 0),
    // Accruals = (net income − operating cash flow) ÷ assets: earnings backed by cash score.
    signal("accrual", () => {
      const ni = r.get("netIncome", i);
      const cfo = r.get("operatingCashFlow", i);
      const ta = r.get("totalAssets", i - 1);
      return all(ni, cfo) ? ratio(ni! - cfo!, ta) : null;
    }, (m) => m < 0),
    // No debt in either year counts as not having added any.
    (() => {
      let debtFree = false;
      const p = r.part("deltaLeverage", () => {
        const now = levAt(i);
        const before = levAt(i - 1);
        debtFree = now === 0 && before === 0;
        return diff(now, before);
      });
      return p.value === null ? p : { ...p, point: p.value < 0 || debtFree ? 1 : 0 };
    })() as Part,
    signal("deltaLiquidity", () => diff(crAt(i), crAt(i - 1)), (m) => m > 0),
    signal("noDilution", () => {
      const now = r.get("dilutedShares", i);
      const before = r.get("dilutedShares", i - 1);
      return all(now, before) ? ratio(now, before)! - 1 : null;
    }, (m) => m <= 0),
    signal("deltaMargin", () => diff(gmAt(i), gmAt(i - 1)), (m) => m > 0),
    signal("deltaTurnover", () => diff(turnAt(i), turnAt(i - 1)), (m) => m > 0),
  ];
  return year(a, i, parts, (p) => p.reduce((s, x) => s + (x.point ?? 0), 0));
}

// ---- Altman Z and Z″ -------------------------------------------------------------------------

function altmanYear(a: StatementSet, i: number, r: Reader, model: "z" | "z2"): YearScore {
  const c = model === "z" ? ALTMAN_Z : ALTMAN_Z2;
  const ta = () => r.get("totalAssets", i);
  const parts = [
    r.part("x1", () => {
      const ca = r.get("currentAssets", i);
      const cl = r.get("currentLiabilities", i);
      const assets = ta();
      return all(ca, cl) ? ratio(ca! - cl!, assets) : null;
    }, { weight: c.x1 }),
    r.part("x2", () => ratio(r.get("retainedEarnings", i), ta()), { weight: c.x2 }),
    // EBIT: operating income, as most data providers do.
    r.part("x3", () => ratio(r.get("operatingIncome", i), ta()), { weight: c.x3 }),
    model === "z"
      ? r.part("x4", () => ratio(r.marketValue(i), r.liabilities(i)), { weight: ALTMAN_Z.x4 })
      : r.part("x4", () => ratio(r.get("equity", i), r.liabilities(i)), { weight: ALTMAN_Z2.x4 }),
    ...(model === "z" ? [r.part("x5", () => ratio(r.get("revenue", i), ta()), { weight: ALTMAN_Z.x5 })] : []),
  ];
  return year(
    a,
    i,
    parts,
    (p) => p.reduce((s, x) => s + x.value! * x.weight!, 0),
    (v) => (v > c.safe ? "safe" : v < c.distress ? "distress" : "grey"),
  );
}

// ---- Beneish M --------------------------------------------------------------------------------

export const BENEISH_INDEXES = ["dsri", "gmi", "aqi", "sgi", "depi", "sgai", "tata", "lvgi"] as const;

/**
 * The eight indexes for year i against i−1. Asset quality uses current assets and net PP&E
 * (the other long-lived assets are what it measures). Total accruals are (net income − operating
 * cash flow) ÷ total assets, the cash-flow form of Beneish, Lee and Nichols (2013, Financial
 * Analysts Journal 69(2)); the 1999 paper built them from changes in working capital.
 */
function beneishYear(a: StatementSet, i: number, r: Reader): YearScore {
  const j = i - 1;
  const g = (k: LineKey, n: number) => r.get(k, n);
  const sales = (n: number) => g("revenue", n);
  const idx = (num: () => number | null, den: () => number | null) => ratio(num(), den());
  // The share of assets that isn't current assets or PP&E (intangibles, deferred costs…).
  const softAssets = (n: number) => {
    const ca = g("currentAssets", n);
    const ppe = g("ppe", n);
    const hard = all(ca, ppe) ? ratio(ca! + ppe!, g("totalAssets", n)) : null;
    return hard === null ? null : 1 - hard;
  };
  const depRate = (n: number) => {
    const dep = g("depreciation", n);
    const ppe = g("ppe", n);
    return all(dep, ppe) ? ratio(dep, dep! + ppe!) : null;
  };
  const lev = (n: number) => {
    const cl = g("currentLiabilities", n);
    const ltd = g("longTermDebt", n);
    const ta = g("totalAssets", n);
    return all(cl, ltd) ? ratio(cl! + ltd!, ta) : null;
  };
  const w = BENEISH;
  const parts = [
    r.part("dsri", () => idx(() => ratio(g("receivables", i), sales(i)), () => ratio(g("receivables", j), sales(j))), { weight: w.dsri }),
    r.part("gmi", () => idx(() => ratio(r.gross(j), sales(j)), () => ratio(r.gross(i), sales(i))), { weight: w.gmi }),
    r.part("aqi", () => idx(() => softAssets(i), () => softAssets(j)), { weight: w.aqi }),
    r.part("sgi", () => idx(() => sales(i), () => sales(j)), { weight: w.sgi }),
    r.part("depi", () => idx(() => depRate(j), () => depRate(i)), { weight: w.depi }),
    r.part("sgai", () => idx(() => ratio(g("sga", i), sales(i)), () => ratio(g("sga", j), sales(j))), { weight: w.sgai }),
    r.part("tata", () => {
      const ni = g("netIncome", i);
      const cfo = g("operatingCashFlow", i);
      const ta = g("totalAssets", i);
      return all(ni, cfo) ? ratio(ni! - cfo!, ta) : null;
    }, { weight: w.tata }),
    r.part("lvgi", () => idx(() => lev(i), () => lev(j)), { weight: w.lvgi }),
  ];
  return year(
    a,
    i,
    parts,
    (p) => w.intercept + p.reduce((s, x) => s + x.value! * x.weight!, 0),
    (v) => (v > w.cutoff ? "flag" : "clear"),
  );
}

/**
 * The index that lifts the score most above a company where nothing changed (every index at 1,
 * accruals at 0, which scores −2.48): fast sales growth alone can push a sound company past the
 * cut-off. Null when no part adds anything or a part is missing.
 */
export function beneishDriver(y: YearScore): (typeof BENEISH_INDEXES)[number] | null {
  let best: { key: string; lift: number } | null = null;
  for (const p of y.parts) {
    if (p.value === null || p.weight === undefined) return null;
    const lift = p.weight * (p.key === "tata" ? p.value : p.value - 1);
    if (lift > 0 && (!best || lift > best.lift)) best = { key: p.key, lift };
  }
  return (best?.key as (typeof BENEISH_INDEXES)[number]) ?? null;
}

// ---- All three --------------------------------------------------------------------------------

/**
 * The scores for the last five fiscal years. `marketValue(end)`: shares × closing price on the
 * fiscal year's last trading day, or null when there's no price (only the original Z needs it).
 */
export function forensicScores(annual: StatementSet, type: BusinessType, sic: number | null, marketValue: (end: string) => number | null = () => null): ForensicScores {
  if (type === "bank" || type === "insurance") {
    const na: NotApplicable = { applies: false, reason: "financial" };
    return { piotroski: na, altman: na, beneish: na };
  }
  const r = new Reader(annual, marketValue);
  const model = isManufacturer(sic) ? "z" : "z2";
  const set = <E extends object>(idx: number[], f: (i: number) => YearScore, extra?: E): ScoreSet<E> =>
    idx.length ? ({ applies: true, years: idx.map((i) => f(i)), ...(extra as E) } as ScoreSet<E>) : { applies: false, reason: "noYears" };
  return {
    piotroski: set(scoredYears(annual, 2), (i) => piotroskiYear(annual, i, r)),
    altman: set(scoredYears(annual, 0), (i) => altmanYear(annual, i, r, model), { model }),
    beneish: set(scoredYears(annual, 1), (i) => beneishYear(annual, i, r)),
  };
}

// ---- From yearly SEC frames (the screener) ------------------------------------------------------

/**
 * Piotroski F and Altman Z″ for the screener, from yearly frames (lib/secFrames.ts): `cur` is the
 * year, `prior` the one before; `assetsPrev` gives the assets a year earlier still. The same
 * formulas as the stock page on those three year ends. Altman is Z″ for everyone (book equity):
 * the screener has no share prices, where the stock page uses the original Z for manufacturers.
 */
export function frameScores(cur: RatioInputs, prior: RatioInputs | null, type: BusinessType): { piotroski: number | null; altmanZ: number | null } {
  if (type === "bank" || type === "insurance") return { piotroski: null, altmanZ: null };
  const p = prior ?? {};
  const line = (now: number | undefined, before?: number, earlier?: number): Cell[] => [earlier, before, now].map((v) => ({ value: typeof v === "number" && Number.isFinite(v) ? v : null }));
  const set: StatementSet = {
    periods: [0, 1, 2].map((k) => ({ end: `${2000 + k}-12-31`, label: `Y${k}` })),
    lines: {
      totalAssets: line(cur.assets, cur.assetsPrev ?? p.assets, p.assetsPrev),
      netIncome: line(cur.netIncome, p.netIncome),
      operatingCashFlow: line(cur.ocf, p.ocf),
      longTermDebt: line(cur.longTermDebt, p.longTermDebt),
      currentAssets: line(cur.currentAssets, p.currentAssets),
      currentLiabilities: line(cur.currentLiabilities, p.currentLiabilities),
      dilutedShares: line(cur.dilutedShares, p.dilutedShares),
      revenue: line(cur.revenue, p.revenue ?? cur.revenuePrev),
      grossProfit: line(cur.grossProfit, p.grossProfit),
      costOfRevenue: line(cur.costOfRevenue, p.costOfRevenue),
      operatingIncome: line(cur.operatingIncome),
      retainedEarnings: line(cur.retainedEarnings),
      totalLiabilities: line(cur.totalLiabilities),
      equity: line(cur.equity),
    },
  };
  const r = new Reader(set, () => null);
  return { piotroski: piotroskiYear(set, 2, r).value, altmanZ: altmanYear(set, 2, r, "z2").value };
}

// ---- Market value at each fiscal year end (original Z) -----------------------------------------

/** The close and share count behind one year's market value. */
export interface YearEndValue {
  /** The fiscal year end. */
  end: string;
  /** The trading day the close is from (the year end, or the last trading day before it). */
  date: string;
  close: number;
  /** Cover-page shares outstanding at the last count before the year end, split-adjusted like the closes. */
  shares: number;
  value: number;
}

/**
 * Shares × close on each fiscal year's last trading day. A year end more than a week after the
 * last close we have (or before the first) gets no value: a stale price would misstate it.
 */
export function yearEndValues(candles: Candle[], shares: SharesHistory, ends: string[]): YearEndValue[] {
  const adj = adjustedShares(shares);
  const out: YearEndValue[] = [];
  for (const end of ends) {
    let last: Candle | undefined;
    for (const c of candles) if (c.time <= end && (!last || c.time > last.time)) last = c;
    if (!last || !(last.close > 0) || (Date.parse(end) - Date.parse(last.time)) / DAY > 7) continue;
    const n = sharesAt(adj, end);
    if (!n) continue;
    out.push({ end, date: last.time, close: last.close, shares: n, value: last.close * n });
  }
  return out;
}
