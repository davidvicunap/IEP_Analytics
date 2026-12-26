// The latest quarter at a glance: each key figure against the same quarter a year earlier
// (the fair comparison for seasonal businesses) and against the quarter before. The figures are
// the statements' own quarters and the catalogue's margins (lib/metrics.ts). Pure.
import { growth, metricValue, type MetricKey } from "./metrics";
import type { LineKey, StatementSet } from "./secFinancials";

export const QUARTER_METRICS = ["revenue", "grossMargin", "operatingMargin", "netIncome", "eps", "freeCashFlow"] as const;
export type QuarterMetric = (typeof QUARTER_METRICS)[number];

/** Margins change in percentage points; everything else in percent. */
export const IS_MARGIN = new Set<QuarterMetric>(["grossMargin", "operatingMargin"]);

export interface QuarterRow {
  key: QuarterMetric;
  now: number | null;
  yearAgo: number | null;
  prior: number | null;
  /** Growth (0.08 = +8 %) for amounts, or the change in points (0.012 = +1.2 pts) for margins. */
  vsYearAgo: number | null;
  vsPrior: number | null;
}

export interface QuarterReview {
  quarter: string; // calendar quarter, "2026-Q3"
  label: string; // the company's own label, "Q4 FY2026"
  end: string;
  yearAgoLabel: string | null;
  priorLabel: string | null;
  filing: { accn: string; form: string | null; filed: string | null } | null; // the report it comes from
  rows: QuarterRow[];
}

const METRIC: Record<QuarterMetric, MetricKey> = { revenue: "revenue", grossMargin: "grossMargin", operatingMargin: "operatingMargin", netIncome: "netIncome", eps: "epsDiluted", freeCashFlow: "freeCashFlow" };

function change(key: QuarterMetric, now: number | null, base: number | null): number | null {
  if (now === null || base === null) return null;
  if (IS_MARGIN.has(key)) return now - base;
  // From a loss there is no percentage, and one from a profit into a loss says less than the two figures beside it.
  return now >= 0 ? growth(base, now) : null;
}

/** Calendar quarter of a period end ("2024-Q3"). Ends a few days into a month count for the month before. */
export function calendarQuarter(end: string): string {
  const d = new Date(Date.parse(end) - 10 * 86_400_000);
  return `${d.getUTCFullYear()}-Q${Math.floor(d.getUTCMonth() / 3) + 1}`;
}

function shiftQuarter(key: string, by: number): string {
  const [y, q] = key.split("-Q").map(Number);
  const i = y * 4 + (q - 1) + by;
  return `${Math.floor(i / 4)}-Q${(i % 4) + 1}`;
}

export function quarterReview(quarterly: StatementSet): QuarterReview | null {
  const { periods, lines } = quarterly;
  const last = periods.length - 1;
  if (last < 0) return null;
  const quarters = periods.map((p) => calendarQuarter(p.end));
  const at = (q: string) => {
    const i = quarters.indexOf(q);
    return i < 0 ? null : i;
  };
  const iYear = at(shiftQuarter(quarters[last], -4));
  const iPrior = at(shiftQuarter(quarters[last], -1));
  const cell = (k: LineKey, i: number) => lines[k]?.[i]?.value ?? null;
  const value = (m: QuarterMetric, i: number | null) => (i === null ? null : metricValue(METRIC[m], { at: (k) => cell(k, i), before: null }));
  const rows = QUARTER_METRICS.map((m): QuarterRow => {
    const now = value(m, last);
    const yearAgo = value(m, iYear);
    const prior = value(m, iPrior);
    return { key: m, now, yearAgo, prior, vsYearAgo: change(m, now, yearAgo), vsPrior: change(m, now, prior) };
  });
  if (rows.every((r) => r.now === null)) return null;
  const p = periods[last];
  return {
    quarter: quarters[last],
    label: p.label,
    end: p.end,
    yearAgoLabel: iYear === null ? null : periods[iYear].label,
    priorLabel: iPrior === null ? null : periods[iPrior].label,
    filing: p.accn ? { accn: p.accn, form: p.form ?? null, filed: p.filed ?? null } : null,
    rows,
  };
}

/** The earnings release (8-K item 2.02) filed for a quarter: the first one within 75 days after it ended. */
export function earningsRelease<F extends { form: string; filed: string; items: string[] }>(filings: F[], quarterEnd: string): F | null {
  const start = Date.parse(quarterEnd);
  const stop = start + 75 * 86_400_000;
  const hits = filings.filter((f) => /^8-K/.test(f.form) && f.items.includes("2.02") && Date.parse(f.filed) > start && Date.parse(f.filed) <= stop);
  hits.sort((a, b) => a.filed.localeCompare(b.filed));
  return hits[0] ?? null;
}
