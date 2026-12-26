// The one catalogue of metrics: what each is, its formula, its unit and the statement lines it
// reads. Every screen that shows a metric computes it here (statements, ratios, charts, the
// condition score, a thesis's checks, the quarter, comps, the screener), so one metric for one
// period has one value everywhere (metricsAgree.test.ts holds them together). Pure.
//
// Rules, the same for all:
//  - A missing figure means no value, never a zero. Two exceptions, stated where they apply: debt
//    due within a year and short-term investments count as none when the filing has no such line.
//  - A ratio needs a base above zero. Growth needs a year before above zero.
//  - Returns and debt multiples need twelve months of income: there is no value for one quarter.
import type { LineKey, StatementKey } from "./secFinancials";

/** US federal statutory rate, used to put operating income on an after-tax basis for ROIC. */
export const TAX_RATE = 0.21;

export type Unit = "usd" | "pct" | "x" | "perShare" | "shares";
export type BusinessType = "general" | "bank" | "insurance" | "reit";

/** A period's figures by statement line, and those of the year before (null when there is none). */
export type Read = (line: LineKey) => number | null;
export interface Figures {
  at: Read;
  before: Read | null;
}

export const DERIVED_KEYS = [
  "grossMargin", "operatingMargin", "netMargin", "fcfMargin",
  "roic", "roe", "roa",
  "revenueGrowth", "epsGrowth", "fcfGrowth", "shareChange",
  "debtToEquity", "netDebtToEbitda", "interestCover", "currentRatio", "equityToAssets",
  "cashConversion", "stockPay",
  "ebitda", "netDebt",
  "fcfPerShare", "bookValuePerShare", "dividendsPerShare",
] as const;
export type DerivedKey = (typeof DERIVED_KEYS)[number];
export type MetricKey = LineKey | DerivedKey;

export type MetricGroup = "profitability" | "returns" | "growth" | "health" | "cash" | "amounts" | "perShare";
export const METRIC_GROUPS: MetricGroup[] = ["profitability", "returns", "growth", "health", "cash", "amounts", "perShare"];

export interface MetricDef {
  key: DerivedKey;
  group: MetricGroup;
  unit: Unit;
  /** Which way is better; null when neither is (an amount). */
  better: "higher" | "lower" | null;
  /** The kinds of business it says something about. */
  appliesTo: readonly BusinessType[];
  /** The statement lines it reads. */
  lines: readonly LineKey[];
  /** Needs a full year: there is none for a single quarter. */
  fullYear?: boolean;
  /** Divided by, or growing from, revenue: unreliable when the SEC data has two totals. */
  onRevenue?: boolean;
  compute: (f: Figures) => number | null;
}

const ALL: BusinessType[] = ["general", "bank", "insurance", "reit"];
// Banks and insurers have no comparable "revenue" (filers tag fees only, gross interest income or
// net revenue) and no split of short and long-term: those metrics are left out for them.
const NON_FIN: BusinessType[] = ["general", "reit"];

const finite = (v: number | null | undefined): v is number => typeof v === "number" && Number.isFinite(v);

/** a ÷ b over a base above zero. */
export const over = (a: number | null | undefined, b: number | null | undefined): number | null => (finite(a) && finite(b) && b > 0 ? a / b : null);
/** Growth on the year before, above zero then: from a loss or nothing, a percentage means nothing. */
export const growth = (before: number | null | undefined, now: number | null | undefined): number | null => (finite(now) && finite(before) && before > 0 ? now / before - 1 : null);

/** Gross profit as reported, or revenue − cost of revenue. */
export function grossProfit(at: Read): number | null {
  const reported = at("grossProfit");
  if (reported !== null) return reported;
  const revenue = at("revenue");
  const cost = at("costOfRevenue");
  return revenue !== null && cost !== null ? revenue - cost : null;
}

/** Operating cash flow − capital spending. */
export function freeCashFlow(at: Read): number | null {
  const ocf = at("operatingCashFlow");
  const capex = at("capex");
  return ocf !== null && capex !== null ? ocf - capex : null;
}

/** Operating income + depreciation and amortization. */
export function ebitda(at: Read): number | null {
  const op = at("operatingIncome");
  const dep = at("depreciation");
  return op !== null && dep !== null ? op + dep : null;
}

/**
 * Long-term debt + debt due within a year − cash − short-term investments. Cash and long-term
 * debt must be reported; the other two count as none when the filing has no such line.
 * `debtFree` counts a missing long-term debt line as none too: for an enterprise value, where a
 * company without debt has no such line and leaving it out would leave its multiples empty.
 */
export function netDebt(at: Read, debtFree = false): number | null {
  const debt = at("longTermDebt") ?? (debtFree ? 0 : null);
  const cash = at("cash");
  return debt !== null && cash !== null ? debt + (at("currentDebt") ?? 0) - cash - (at("shortTermInvestments") ?? 0) : null;
}

/** Something ÷ equity, which means nothing once equity is gone (often bought back). */
const onEquity = (f: Figures, value: (equity: number) => number | null) => {
  const equity = f.at("equity");
  return equity !== null && equity > 0 ? value(equity) : null;
};

export const METRICS: Record<DerivedKey, MetricDef> = {
  grossMargin: { key: "grossMargin", group: "profitability", unit: "pct", better: "higher", appliesTo: ["general"], lines: ["revenue", "costOfRevenue", "grossProfit"], onRevenue: true, compute: (f) => over(grossProfit(f.at), f.at("revenue")) },
  operatingMargin: { key: "operatingMargin", group: "profitability", unit: "pct", better: "higher", appliesTo: NON_FIN, lines: ["operatingIncome", "revenue"], onRevenue: true, compute: (f) => over(f.at("operatingIncome"), f.at("revenue")) },
  netMargin: { key: "netMargin", group: "profitability", unit: "pct", better: "higher", appliesTo: NON_FIN, lines: ["netIncome", "revenue"], onRevenue: true, compute: (f) => over(f.at("netIncome"), f.at("revenue")) },
  fcfMargin: { key: "fcfMargin", group: "profitability", unit: "pct", better: "higher", appliesTo: NON_FIN, lines: ["operatingCashFlow", "capex", "revenue"], onRevenue: true, compute: (f) => over(freeCashFlow(f.at), f.at("revenue")) },

  roic: {
    key: "roic", group: "returns", unit: "pct", better: "higher", appliesTo: ["general"], lines: ["operatingIncome", "equity", "longTermDebt"], fullYear: true,
    compute: (f) =>
      onEquity(f, (equity) => {
        const op = f.at("operatingIncome");
        const debt = f.at("longTermDebt");
        return op !== null && debt !== null ? over(op * (1 - TAX_RATE), equity + debt) : null;
      }),
  },
  roe: { key: "roe", group: "returns", unit: "pct", better: "higher", appliesTo: ALL, lines: ["netIncome", "equity"], fullYear: true, compute: (f) => onEquity(f, (equity) => over(f.at("netIncome"), equity)) },
  roa: { key: "roa", group: "returns", unit: "pct", better: "higher", appliesTo: ALL, lines: ["netIncome", "totalAssets"], fullYear: true, compute: (f) => over(f.at("netIncome"), f.at("totalAssets")) },

  revenueGrowth: { key: "revenueGrowth", group: "growth", unit: "pct", better: "higher", appliesTo: NON_FIN, lines: ["revenue"], onRevenue: true, compute: (f) => growth(f.before?.("revenue"), f.at("revenue")) },
  epsGrowth: { key: "epsGrowth", group: "growth", unit: "pct", better: "higher", appliesTo: ALL, lines: ["epsDiluted"], compute: (f) => growth(f.before?.("epsDiluted"), f.at("epsDiluted")) },
  fcfGrowth: { key: "fcfGrowth", group: "growth", unit: "pct", better: "higher", appliesTo: NON_FIN, lines: ["operatingCashFlow", "capex"], compute: (f) => growth(f.before && freeCashFlow(f.before), freeCashFlow(f.at)) },
  shareChange: { key: "shareChange", group: "growth", unit: "pct", better: "lower", appliesTo: ALL, lines: ["dilutedShares"], compute: (f) => growth(f.before?.("dilutedShares"), f.at("dilutedShares")) },

  debtToEquity: { key: "debtToEquity", group: "health", unit: "x", better: "lower", appliesTo: NON_FIN, lines: ["longTermDebt", "equity"], compute: (f) => onEquity(f, (equity) => over(f.at("longTermDebt"), equity)) },
  netDebtToEbitda: { key: "netDebtToEbitda", group: "health", unit: "x", better: "lower", appliesTo: NON_FIN, lines: ["longTermDebt", "currentDebt", "cash", "shortTermInvestments", "operatingIncome", "depreciation"], fullYear: true, compute: (f) => over(netDebt(f.at), ebitda(f.at)) },
  interestCover: { key: "interestCover", group: "health", unit: "x", better: "higher", appliesTo: NON_FIN, lines: ["operatingIncome", "interestExpense"], compute: (f) => over(f.at("operatingIncome"), f.at("interestExpense")) },
  currentRatio: { key: "currentRatio", group: "health", unit: "x", better: "higher", appliesTo: ["general"], lines: ["currentAssets", "currentLiabilities"], compute: (f) => over(f.at("currentAssets"), f.at("currentLiabilities")) },
  equityToAssets: { key: "equityToAssets", group: "health", unit: "pct", better: "higher", appliesTo: ["bank", "insurance"], lines: ["equity", "totalAssets"], compute: (f) => over(f.at("equity"), f.at("totalAssets")) },

  cashConversion: { key: "cashConversion", group: "cash", unit: "x", better: "higher", appliesTo: NON_FIN, lines: ["operatingCashFlow", "netIncome"], compute: (f) => over(f.at("operatingCashFlow"), f.at("netIncome")) },
  stockPay: { key: "stockPay", group: "cash", unit: "pct", better: "lower", appliesTo: NON_FIN, lines: ["stockComp", "revenue"], onRevenue: true, compute: (f) => over(f.at("stockComp"), f.at("revenue")) },

  ebitda: { key: "ebitda", group: "amounts", unit: "usd", better: null, appliesTo: NON_FIN, lines: ["operatingIncome", "depreciation"], compute: (f) => ebitda(f.at) },
  netDebt: { key: "netDebt", group: "amounts", unit: "usd", better: null, appliesTo: NON_FIN, lines: ["longTermDebt", "currentDebt", "cash", "shortTermInvestments"], compute: (f) => netDebt(f.at) },

  fcfPerShare: { key: "fcfPerShare", group: "perShare", unit: "perShare", better: "higher", appliesTo: NON_FIN, lines: ["operatingCashFlow", "capex", "dilutedShares"], compute: (f) => over(freeCashFlow(f.at), f.at("dilutedShares")) },
  bookValuePerShare: { key: "bookValuePerShare", group: "perShare", unit: "perShare", better: "higher", appliesTo: ALL, lines: ["equity", "dilutedShares"], compute: (f) => over(f.at("equity"), f.at("dilutedShares")) },
  dividendsPerShare: { key: "dividendsPerShare", group: "perShare", unit: "perShare", better: null, appliesTo: ALL, lines: ["dividendsPaid", "dilutedShares"], compute: (f) => over(f.at("dividendsPaid"), f.at("dilutedShares")) },
};

const LINE_UNITS: Partial<Record<LineKey, Unit>> = { epsDiluted: "perShare", dilutedShares: "shares" };
const DERIVED = new Set<string>(DERIVED_KEYS);

export const isDerived = (k: MetricKey): k is DerivedKey => DERIVED.has(k);
export const unitOf = (k: MetricKey): Unit => (isDerived(k) ? METRICS[k].unit : (LINE_UNITS[k] ?? "usd"));
export const appliesTo = (k: MetricKey, type: BusinessType): boolean => !isDerived(k) || METRICS[k].appliesTo.includes(type);

/** A metric for one period: a statement line as reported, or its formula. */
export function metricValue(k: MetricKey, f: Figures): number | null {
  const v = isDerived(k) ? METRICS[k].compute(f) : f.at(k);
  return finite(v) ? v : null;
}

/** SIC ranges with their own metric sets (banks, insurers and REITs differ). */
export function businessType(sic: number | null | undefined): BusinessType {
  if (!sic) return "general";
  if ((sic >= 6000 && sic <= 6199) || sic === 6211) return "bank";
  if (sic >= 6300 && sic <= 6411) return "insurance";
  if (sic === 6798) return "reit";
  return "general";
}

export type { StatementKey };
