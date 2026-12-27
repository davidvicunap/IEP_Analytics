// Business figures a thesis can watch: the last 12 months from the company's latest 10-Q or
// 10-K, compared with the 12 months a year earlier. The figures are the catalogue's
// (lib/metrics.ts), the same as on every other screen; here each missing one says why.
// A figure that can't be computed says why; a gap is never read as zero. Pure: thesesData and
// the /api/sec/kpis route load the statements.
import { metricValue, type DerivedKey, type Figures } from "./metrics";
import { ttmAt } from "./statements";
import type { Financials, LineKey, Period, StatementSet } from "./secFinancials";

export const KPI_KEYS = ["revenueGrowth", "grossMargin", "operatingMargin", "fcfMargin", "roic", "shareChange", "netDebtToEbitda"] as const;
export type KpiKey = (typeof KPI_KEYS)[number];

/** "pct": a percentage (thresholds are typed in percent); "x": a multiple. */
export const KPI_UNIT: Record<KpiKey, "pct" | "x"> = {
  revenueGrowth: "pct",
  grossMargin: "pct",
  operatingMargin: "pct",
  fcfMargin: "pct",
  roic: "pct",
  shareChange: "pct",
  netDebtToEbitda: "x",
};

/** The side a thesis usually wants: dilution and leverage low, the rest high. */
export const KPI_KEEP: Record<KpiKey, "above" | "below"> = {
  revenueGrowth: "above",
  grossMargin: "above",
  operatingMargin: "above",
  fcfMargin: "above",
  roic: "above",
  shareChange: "below",
  netDebtToEbitda: "below",
};

/** Readings and thresholds are compared at the precision they're shown with. */
export const KPI_DIGITS: Record<"pct" | "x", number> = { pct: 1, x: 2 };

/** Why a figure couldn't be computed. */
export type KpiGap =
  | "revenue" | "priorYear" | "grossProfit" | "operatingIncome" | "cashFlow" | "equity"
  | "shares" | "debt" | "cash" | "ebitda" | "negativeBase" | "negativeEbitda";

/** A figure in display units (percent or ×), or the reason it's missing. */
export type KpiReading = { value: number; gap?: undefined } | { value: null; gap: KpiGap };

export interface KpiSnapshot {
  /** The company's SEC number, for links to the filing (null: not known). */
  cik: number | null;
  /** "ttm": the four quarters to the latest 10-Q (or 10-K); "fy": the latest fiscal year. */
  basis: "ttm" | "fy";
  /** The company's label for the last period ("Q1 FY2027", "FY2026") and its end. */
  label: string;
  end: string;
  /** The period compared against (growth, share count), a year earlier. */
  prior: { label: string; end: string } | null;
  /** The report the figures come from. */
  filing: { accn: string; form: string | null; filed: string | null } | null;
  values: Record<KpiKey, KpiReading>;
}

const DAY = 86_400_000;
const daysApart = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / DAY;
const yearApart = (a: string, b: string) => Math.abs(daysApart(a, b) - 365) <= 20;

/** One 12-month column: flows over the period, balances and share count at its end. */
interface Col {
  period: Period;
  at: (k: LineKey) => number | null;
}

const cell = (set: StatementSet, k: LineKey, i: number) => set.lines[k]?.[i]?.value ?? null;

function annualCol(a: StatementSet, i: number): Col | null {
  if (i < 0 || i >= a.periods.length) return null;
  return { period: a.periods[i], at: (k) => cell(a, k, i) };
}

/** The four quarters to quarter `i`, when they follow each other (lib/statements.ts: the statements' last-12-months column). */
function ttmCol(q: StatementSet, i: number): Col | null {
  const c = ttmAt(q, i);
  return c ? { period: q.periods[i], at: (k) => c.cells[k]?.value ?? null } : null;
}

/** The latest 12 months and the 12 months a year before, from quarters when they're newer than the last fiscal year. */
function columns(fin: Pick<Financials, "annual" | "quarterly">): { basis: "ttm" | "fy"; now: Col; prior: Col | null } | null {
  const a = fin.annual;
  const q = fin.quarterly;
  const qi = q.periods.length - 1;
  const ai = a.periods.length - 1;
  const fy = annualCol(a, ai);
  const ttm = ttmCol(q, qi);
  // A 10-K's fourth quarter ends with the fiscal year: the year itself is the cleaner figure.
  if (ttm && (!fy || ttm.period.end > fy.period.end)) {
    const back = ttmCol(q, qi - 4);
    const prior = back && yearApart(back.period.end, ttm.period.end) ? back : (annualCol(a, a.periods.findIndex((p) => yearApart(p.end, ttm.period.end))) ?? null);
    // Diluted shares: the latest quarter's weighted average against the same quarter a year before,
    // also when that quarter has no full year behind it.
    const yearAgo = qi >= 4 && yearApart(q.periods[qi - 4].end, q.periods[qi].end) ? cell(q, "dilutedShares", qi - 4) : null;
    return { basis: "ttm", now: ttm, prior: prior && { period: prior.period, at: (k) => (k === "dilutedShares" ? yearAgo : prior.at(k)) } };
  }
  if (!fy) return null;
  const back = ai >= 1 && yearApart(a.periods[ai - 1].end, a.periods[ai].end) ? annualCol(a, ai - 1) : null;
  return { basis: "fy", now: fy, prior: back };
}

const gap = (g: KpiGap): KpiReading => ({ value: null, gap: g });
const round = (v: number, unit: "pct" | "x") => {
  const f = 10 ** KPI_DIGITS[unit];
  return Math.round(v * f) / f;
};

/** What keeps a metric from having a value, read in the order its formula needs its lines. */
function gapOf(k: KpiKey, { at, before }: Figures): KpiGap {
  const none = (line: LineKey) => at(line) === null;
  switch (k) {
    case "revenueGrowth":
      return none("revenue") ? "revenue" : (before?.("revenue") ?? null) === null ? "priorYear" : "negativeBase";
    case "shareChange":
      return none("dilutedShares") ? "shares" : (before?.("dilutedShares") ?? null) === null ? "priorYear" : "negativeBase";
    case "roic":
      return none("operatingIncome") ? "operatingIncome" : none("equity") ? "equity" : none("longTermDebt") ? "debt" : "negativeBase";
    case "netDebtToEbitda":
      return none("longTermDebt") ? "debt" : none("cash") ? "cash" : none("operatingIncome") || none("depreciation") ? "ebitda" : "negativeEbitda";
    default:
      if (none("revenue")) return "revenue";
      if (at("revenue")! <= 0) return "negativeBase";
      return k === "grossMargin" ? "grossProfit" : k === "operatingMargin" ? "operatingIncome" : "cashFlow";
  }
}

/** Every figure a thesis can watch, for the company's latest 12 months. Null when there is no period at all. */
export function kpiSnapshot(fin: Pick<Financials, "annual" | "quarterly"> & { cik?: number }): KpiSnapshot | null {
  const c = columns(fin);
  if (!c) return null;
  const { now, prior } = c;
  const figures: Figures = { at: now.at, before: prior?.at ?? null };
  const read = (k: KpiKey): KpiReading => {
    const v = metricValue(k satisfies DerivedKey, figures);
    const unit = KPI_UNIT[k];
    return v === null ? gap(gapOf(k, figures)) : { value: round(unit === "pct" ? v * 100 : v, unit) };
  };

  const p = now.period;
  return {
    cik: fin.cik ?? null,
    basis: c.basis,
    label: p.label,
    end: p.end,
    prior: prior ? { label: prior.period.label, end: prior.period.end } : null,
    filing: p.accn ? { accn: p.accn, form: p.form ?? null, filed: p.filed ?? null } : null,
    values: Object.fromEntries(KPI_KEYS.map((k) => [k, read(k)])) as Record<KpiKey, KpiReading>,
  };
}

/** True when the reading breaks the line the thesis set (equal holds). */
export function kpiBroken(reading: number, keep: "above" | "below", level: number): boolean {
  return keep === "above" ? reading < level : reading > level;
}

/** A threshold typed by the user, within sane bounds for its unit. */
export function validKpiLevel(metric: KpiKey, v: unknown): v is number {
  const max = KPI_UNIT[metric] === "pct" ? 1000 : 100;
  return typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= max;
}
