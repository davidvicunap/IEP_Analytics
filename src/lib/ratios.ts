// Financial ratios with context: the same formulas run on a company's own history (from its
// SEC statements) and on its peers (SEC frames), so percentiles compare like with like.
import { METRICS, businessType, metricValue, type BusinessType, type DerivedKey, type Figures } from "./metrics";
import type { LineKey, StatementSet } from "./secFinancials";

export { TAX_RATE, businessType, type BusinessType } from "./metrics";

export type RatioKey =
  | "grossMargin" | "operatingMargin" | "netMargin" | "fcfMargin"
  | "roe" | "roa" | "roic"
  | "debtToEquity" | "equityToAssets"
  | "revenueGrowth" | "epsGrowth";

export type RatioGroup = "profitability" | "returns" | "health" | "growth";
export type RatioNote = "negativeEquity" | "smallEquity" | "negativeBase" | "revenueAmbiguous";

/** Raw annual figures a ratio needs. Balance-sheet values are at the period end. */
export interface RatioInputs {
  revenue?: number;
  revenuePrev?: number;
  grossProfit?: number;
  costOfRevenue?: number;
  operatingIncome?: number;
  netIncome?: number;
  eps?: number;
  epsPrev?: number;
  ocf?: number;
  capex?: number;
  equity?: number;
  assets?: number;
  longTermDebt?: number;
  currentDebt?: number;
  cash?: number;
  shortTermInvestments?: number;
  depreciation?: number;
  // For the screener's Piotroski F and Altman Z″ (lib/factors.ts).
  currentAssets?: number;
  currentLiabilities?: number;
  retainedEarnings?: number;
  totalLiabilities?: number;
  dilutedShares?: number;
  assetsPrev?: number; // total assets at the end of the year before
  revenueAmbiguous?: number; // 1 when the SEC data has two revenue totals more than 2 % apart
  // For the condition score's treatment of shareholders and financial strength (lib/condition.ts).
  stockComp?: number;
  dividendsPaid?: number;
  buybacks?: number;
  interestExpense?: number;
}
export const INPUT_KEYS: (keyof RatioInputs)[] = [
  "revenue", "revenuePrev", "grossProfit", "costOfRevenue", "operatingIncome", "netIncome",
  "eps", "epsPrev", "ocf", "capex", "equity", "assets", "longTermDebt", "currentDebt", "cash", "shortTermInvestments", "depreciation",
  "currentAssets", "currentLiabilities", "retainedEarnings", "totalLiabilities", "dilutedShares", "assetsPrev", "revenueAmbiguous",
  "stockComp", "dividendsPaid", "buybacks", "interestExpense",
];


/** The statement line behind each input: the SEC's frames and the statements name the same figures differently. */
const INPUT_OF: Partial<Record<LineKey, keyof RatioInputs>> = {
  revenue: "revenue", grossProfit: "grossProfit", costOfRevenue: "costOfRevenue", operatingIncome: "operatingIncome", netIncome: "netIncome", epsDiluted: "eps",
  operatingCashFlow: "ocf", capex: "capex", equity: "equity", totalAssets: "assets", longTermDebt: "longTermDebt", currentDebt: "currentDebt", cash: "cash",
  shortTermInvestments: "shortTermInvestments", depreciation: "depreciation", currentAssets: "currentAssets", currentLiabilities: "currentLiabilities",
  retainedEarnings: "retainedEarnings", totalLiabilities: "totalLiabilities", dilutedShares: "dilutedShares", stockComp: "stockComp", dividendsPaid: "dividendsPaid",
  buybacks: "buybacks", interestExpense: "interestExpense",
};
/** The year-before figures a row carries itself. */
const PREV_OF: Partial<Record<LineKey, keyof RatioInputs>> = { revenue: "revenuePrev", epsDiluted: "epsPrev", totalAssets: "assetsPrev" };

const num = (v: number | undefined): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** A row of inputs as the catalogue reads a period: its lines, and the year before's from the row or from `prior`. */
export function figuresOf(i: RatioInputs, prior: RatioInputs | null = null): Figures {
  const from = (r: RatioInputs, map: typeof INPUT_OF) => (line: LineKey) => {
    const k = map[line];
    return k ? num(r[k]) : null;
  };
  const own = from(i, PREV_OF);
  const older = prior ? from(prior, INPUT_OF) : null;
  return { at: from(i, INPUT_OF), before: (line) => (PREV_OF[line] ? own(line) : (older?.(line) ?? null)) };
}

/**
 * A metric for one company's year in the SEC's frames, as the score, the screener and the ratios'
 * industry comparison read it: null when it doesn't fit the business, or when it rests on revenue
 * and the SEC data has two totals for it.
 */
export function frameMetric(key: DerivedKey, type: BusinessType, cur: RatioInputs, prior: RatioInputs | null = null): number | null {
  if (!METRICS[key].appliesTo.includes(type) || (METRICS[key].onRevenue && cur.revenueAmbiguous)) return null;
  return metricValue(key, figuresOf(cur, prior));
}

interface RatioDef {
  key: RatioKey;
  group: RatioGroup;
  better: "higher" | "lower";
  appliesTo: readonly BusinessType[];
  compute: (i: RatioInputs) => number | null;
}

const KEYS: [RatioKey, RatioGroup][] = [
  ["grossMargin", "profitability"], ["operatingMargin", "profitability"], ["netMargin", "profitability"], ["fcfMargin", "profitability"],
  ["roe", "returns"], ["roa", "returns"], ["roic", "returns"],
  ["debtToEquity", "health"], ["equityToAssets", "health"],
  ["revenueGrowth", "growth"], ["epsGrowth", "growth"],
];
/** The ratios compared with an industry, with the catalogue's formulas (lib/metrics.ts). */
export const RATIOS: RatioDef[] = KEYS.map(([key, group]) => ({ key, group, better: METRICS[key].better!, appliesTo: METRICS[key].appliesTo, compute: (i) => metricValue(key, figuresOf(i)) }));

/** Ratios divided by (or growing from) revenue. */
export const REVENUE_BASED = new Set<RatioKey>(KEYS.map(([k]) => k).filter((k) => METRICS[k].onRevenue));

const ok = (...v: (number | undefined)[]) => v.every((x) => typeof x === "number" && Number.isFinite(x));

/** Every ratio for one period; null when an input is missing or the base is zero/negative. */
export function computeRatios(i: RatioInputs): Record<RatioKey, number | null> {
  return Object.fromEntries(RATIOS.map((r) => [r.key, r.compute(i)])) as Record<RatioKey, number | null>;
}

/** Why a ratio is missing or needs care, so the UI can say it instead of showing a bare dash. */
export function ratioNote(key: RatioKey, i: RatioInputs, type: BusinessType): RatioNote | null {
  const equityBased = key === "roe" || key === "debtToEquity" || key === "roic";
  if (equityBased && ok(i.equity) && i.equity! <= 0) return "negativeEquity";
  if (key === "roe" && type === "general" && ok(i.equity, i.assets) && i.assets! > 0 && i.equity! > 0 && i.equity! / i.assets! < 0.1) {
    return "smallEquity"; // buybacks shrink equity and inflate ROE
  }
  if (key === "revenueGrowth" && ok(i.revenuePrev) && i.revenuePrev! <= 0) return "negativeBase";
  if (REVENUE_BASED.has(key) && i.revenueAmbiguous) return "revenueAmbiguous";
  if (key === "epsGrowth" && ok(i.epsPrev) && i.epsPrev! <= 0) return "negativeBase";
  return null;
}

export const applies = (key: RatioKey, type: BusinessType) => RATIOS.find((r) => r.key === key)!.appliesTo.includes(type);

/** Percentile rank 0–100: share of values below x, counting ties as half. */
export function percentileRank(values: number[], x: number): number | null {
  if (values.length === 0) return null;
  let below = 0;
  let equal = 0;
  for (const v of values) {
    if (v < x) below++;
    else if (v === x) equal++;
  }
  return Math.round(((below + equal / 2) / values.length) * 100);
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

const DAY = 86_400_000;
const yearApart = (a: string, b: string) => Math.abs(Date.parse(b) - Date.parse(a) - 365 * DAY) <= 20 * DAY;

/** Per-period inputs from annual statements; "previous" values only from the year right before. */
export function inputsFromStatements(set: StatementSet): RatioInputs[] {
  const v = (key: keyof StatementSet["lines"], i: number) => set.lines[key]?.[i]?.value ?? undefined;
  return set.periods.map((p, i) => {
    const prevOk = i > 0 && yearApart(set.periods[i - 1].end, p.end);
    const revAlt = set.lines.revenue?.[i]?.alt || (prevOk && set.lines.revenue?.[i - 1]?.alt);
    const inputs: RatioInputs = {
      revenueAmbiguous: revAlt ? 1 : undefined,
      revenue: v("revenue", i),
      revenuePrev: prevOk ? v("revenue", i - 1) : undefined,
      grossProfit: v("grossProfit", i),
      costOfRevenue: v("costOfRevenue", i),
      operatingIncome: v("operatingIncome", i),
      netIncome: v("netIncome", i),
      eps: v("epsDiluted", i),
      epsPrev: prevOk ? v("epsDiluted", i - 1) : undefined,
      ocf: v("operatingCashFlow", i),
      capex: v("capex", i),
      equity: v("equity", i),
      assets: v("totalAssets", i),
      longTermDebt: v("longTermDebt", i),
      currentDebt: v("currentDebt", i),
      cash: v("cash", i),
      shortTermInvestments: v("shortTermInvestments", i),
      depreciation: v("depreciation", i),
      currentAssets: v("currentAssets", i),
      currentLiabilities: v("currentLiabilities", i),
      retainedEarnings: v("retainedEarnings", i),
      totalLiabilities: v("totalLiabilities", i),
      dilutedShares: v("dilutedShares", i),
      assetsPrev: prevOk ? v("totalAssets", i - 1) : undefined,
      stockComp: v("stockComp", i),
      dividendsPaid: v("dividendsPaid", i),
      buybacks: v("buybacks", i),
      interestExpense: v("interestExpense", i),
    };
    for (const k of INPUT_KEYS) if (inputs[k] === undefined) delete inputs[k];
    return inputs;
  });
}
