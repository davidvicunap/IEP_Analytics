// Business figures a thesis can watch: the last 12 months from the company's latest 10-Q or
// 10-K, compared with the 12 months a year earlier. Same definitions as the ratios on the
// Financials tab (ROIC on operating income after a 21 % tax, over equity plus long-term debt).
// A figure that can't be computed says why; a gap is never read as zero. Pure: thesesData and
// the /api/sec/kpis route load the statements.
import { TAX_RATE } from "./ratios";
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
const quarterApart = (a: string, b: string) => {
  const d = daysApart(a, b);
  return d >= 80 && d <= 100;
};
const yearApart = (a: string, b: string) => Math.abs(daysApart(a, b) - 365) <= 20;

/** One 12-month column: flows over the period, balances and share count at its end. */
interface Col {
  period: Period;
  flow: (k: LineKey) => number | null;
  at: (k: LineKey) => number | null;
}

const cell = (set: StatementSet, k: LineKey, i: number) => set.lines[k]?.[i]?.value ?? null;

function annualCol(a: StatementSet, i: number): Col | null {
  if (i < 0 || i >= a.periods.length) return null;
  return { period: a.periods[i], flow: (k) => cell(a, k, i), at: (k) => cell(a, k, i) };
}

/** The four quarters to quarter `i`, when they follow each other; flows add up, balances are the last quarter's. */
function ttmCol(q: StatementSet, i: number): Col | null {
  if (i < 3 || i >= q.periods.length) return null;
  const idx = [i - 3, i - 2, i - 1, i];
  if (!idx.slice(1).every((j, n) => quarterApart(q.periods[idx[n]].end, q.periods[j].end))) return null;
  return {
    period: q.periods[i],
    flow: (k) => {
      const v = idx.map((j) => cell(q, k, j));
      return v.every((x) => x !== null) ? v.reduce((s, x) => s + x!, 0) : null;
    },
    at: (k) => cell(q, k, i),
  };
}

/** The latest 12 months and the 12 months a year before, from quarters when they're newer than the last fiscal year. */
function columns(fin: Pick<Financials, "annual" | "quarterly">): { basis: "ttm" | "fy"; now: Col; prior: Col | null; shares: [number | null, number | null] } | null {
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
    // Diluted shares: the latest quarter's weighted average against the same quarter a year before.
    const yearAgo = qi >= 4 && yearApart(q.periods[qi - 4].end, q.periods[qi].end) ? cell(q, "dilutedShares", qi - 4) : null;
    return { basis: "ttm", now: ttm, prior, shares: [cell(q, "dilutedShares", qi), yearAgo] };
  }
  if (!fy) return null;
  const back = ai >= 1 && yearApart(a.periods[ai - 1].end, a.periods[ai].end) ? annualCol(a, ai - 1) : null;
  return { basis: "fy", now: fy, prior: back, shares: [cell(a, "dilutedShares", ai), back ? cell(a, "dilutedShares", ai - 1) : null] };
}

const gap = (g: KpiGap): KpiReading => ({ value: null, gap: g });
const round = (v: number, unit: "pct" | "x") => {
  const f = 10 ** KPI_DIGITS[unit];
  return Math.round(v * f) / f;
};
const pct = (v: number): KpiReading => ({ value: round(v * 100, "pct") });

/** Every figure a thesis can watch, for the company's latest 12 months. Null when there is no period at all. */
export function kpiSnapshot(fin: Pick<Financials, "annual" | "quarterly"> & { cik?: number }): KpiSnapshot | null {
  const c = columns(fin);
  if (!c) return null;
  const { now, prior } = c;
  const revenue = now.flow("revenue");
  const opInc = now.flow("operatingIncome");

  const revenueGrowth = ((): KpiReading => {
    if (revenue === null) return gap("revenue");
    const before = prior?.flow("revenue") ?? null;
    if (before === null) return gap("priorYear");
    if (before <= 0) return gap("negativeBase");
    return pct(revenue / before - 1);
  })();

  // Margins need a positive revenue to mean anything.
  const margin = (num: number | null, missing: KpiGap): KpiReading => {
    if (revenue === null) return gap("revenue");
    if (revenue <= 0) return gap("negativeBase");
    return num === null ? gap(missing) : pct(num / revenue);
  };
  const cogs = now.flow("costOfRevenue");
  const gross = now.flow("grossProfit") ?? (revenue !== null && cogs !== null ? revenue - cogs : null);
  const ocf = now.flow("operatingCashFlow");
  const capex = now.flow("capex");

  const roic = ((): KpiReading => {
    if (opInc === null) return gap("operatingIncome");
    const equity = now.at("equity");
    const debt = now.at("longTermDebt");
    if (equity === null) return gap("equity");
    if (debt === null) return gap("debt");
    const base = equity + debt;
    return base > 0 ? pct((opInc * (1 - TAX_RATE)) / base) : gap("negativeBase");
  })();

  const shareChange = ((): KpiReading => {
    const [s, before] = c.shares;
    if (s === null) return gap("shares");
    if (before === null) return gap("priorYear");
    return before > 0 ? pct(s / before - 1) : gap("negativeBase");
  })();

  // Net debt = long-term debt + debt due within a year − cash − short-term investments. The last
  // three are added when the filing reports them; long-term debt and cash are required.
  const netDebtToEbitda = ((): KpiReading => {
    const debt = now.at("longTermDebt");
    const cash = now.at("cash");
    if (debt === null) return gap("debt");
    if (cash === null) return gap("cash");
    const dep = now.flow("depreciation");
    if (opInc === null || dep === null) return gap("ebitda");
    const ebitda = opInc + dep;
    if (ebitda <= 0) return gap("negativeEbitda");
    const net = debt + (now.at("currentDebt") ?? 0) - cash - (now.at("shortTermInvestments") ?? 0);
    return { value: round(net / ebitda, "x") };
  })();

  const p = now.period;
  return {
    cik: fin.cik ?? null,
    basis: c.basis,
    label: p.label,
    end: p.end,
    prior: prior ? { label: prior.period.label, end: prior.period.end } : null,
    filing: p.accn ? { accn: p.accn, form: p.form ?? null, filed: p.filed ?? null } : null,
    values: {
      revenueGrowth,
      grossMargin: margin(gross, "grossProfit"),
      operatingMargin: margin(opInc, "operatingIncome"),
      fcfMargin: margin(ocf !== null && capex !== null ? ocf - capex : null, "cashFlow"),
      roic,
      shareChange,
      netDebtToEbitda,
    },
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
