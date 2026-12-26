// What the segments view shows of a company's breakdowns (lib/segmentHistory.ts): the periods, the
// lines it still reports and the ones it stopped, what they leave out of the revenue the statements
// give, and the sentences that name the largest, the fastest and the one that shrank. Pure.
import type { FinancialsPayload } from "./financials";
import type { Mode } from "./financialsView";
import { growth, over } from "./metrics";
import { segmentLine, segmentView, type Per, type Series } from "./metricSeries";
import type { LineKind, SegmentHistory, SegmentLine } from "./segmentHistory";
import { AXIS_KINDS, type AxisKind } from "./segments";
import { statementColumns, type DisplayColumn } from "./statementColumns";

type Fin = Pick<FinancialsPayload, "symbol" | "annual" | "quarterly">;

export interface SegmentRow {
  line: SegmentLine;
  series: Series;
}
export interface SegmentTable {
  /** The first period shown, as a place in the history's periods. */
  from: number;
  periods: { label: string; end: string }[];
  rows: SegmentRow[];
  /** Lines with figures in these periods, but none lately. */
  old: SegmentRow[];
  /** Operating income by segment, beside the segments. */
  profit: SegmentRow[];
  /** The company's revenue in each period, read like the lines. */
  total: (number | null)[];
  /** What the lines leave out of it; null when they leave nothing worth a row, or when it reads as change. */
  rest: (number | null)[] | null;
  /** The lines add up to more than the revenue: the filings cut it more than one way. */
  overlap: boolean;
}

/** Below this share of revenue, what's left out is rounding. */
const ROUNDING = 0.005;
/** A quarterly line a report skips now and then is still reported. */
const LATELY = { annual: 0, quarterly: 3, ttm: 3 } as const;
/** Lines below this share of revenue are too small for a sentence of their own. */
const MATERIAL = 0.05;
const SAYS_YEARS = 3;

/** The breakdowns the company gives, by segment first. */
export const kindsOf = (h: SegmentHistory): AxisKind[] => AXIS_KINDS.filter((k) => h.lines.some((l) => l.kind === k));

const DAY = 86_400_000;
const revenueAt = (cols: readonly DisplayColumn[], end: string): DisplayColumn | undefined => cols.find((c) => Math.abs(Date.parse(c.period.end) - Date.parse(end)) <= 7 * DAY);

export function segmentTable(h: SegmentHistory, fin: Fin, kind: AxisKind, per: Per, years: "5" | "10" | "all", mode: Mode): SegmentTable {
  const { periods } = per === "annual" ? h.annual : h.quarterly;
  const rowsOf = (k: LineKind): SegmentRow[] =>
    h.lines.flatMap((line) => {
      const series = line.kind === k ? segmentLine(fin.symbol, h, line.id as `${LineKind}:${string}`, per, mode, fin) : null;
      return series?.points.some((p) => p.value !== null) ? [{ line, series }] : [];
    });
  const all = rowsOf(kind);
  const profitAll = kind === "segments" ? rowsOf("profit") : [];
  const has = (r: SegmentRow, i: number) => segmentView(r.line, h, per).points[i] != null;
  const lines = [...all, ...profitAll];
  const first = periods.findIndex((_, i) => lines.some((r) => has(r, i)));
  const max = years === "all" ? periods.length : Number(years) * (per === "annual" ? 1 : 4);
  const from = first < 0 ? periods.length : Math.max(first, periods.length - max);
  const shown = periods.slice(from);
  // The newest period any line has: right after a report lands, its lines may still be on their way.
  const newest = periods.findLastIndex((_, i) => lines.some((r) => has(r, i)));
  const lately = (r: SegmentRow) => Array.from({ length: LATELY[per] + 1 }, (_, k) => newest - k).some((i) => i >= 0 && has(r, i));
  const inView = (r: SegmentRow) => shown.some((_, i) => has(r, from + i));

  const cols = statementColumns(fin, per).actual;
  const revenue = shown.map((p) => revenueAt(cols, p.end));
  const amount = revenue.map((c) => c?.cells.revenue?.value ?? null);
  const parts = shown.map((_, i) => {
    const v = all.flatMap((r) => segmentView(r.line, h, per).points[from + i]?.v ?? []);
    return v.length ? v.reduce((a, b) => a + b, 0) : null;
  });
  const overlap = parts.some((s, i) => s !== null && amount[i] !== null && s > amount[i]! * (1 + 2 * ROUNDING));
  // A line with no figure in the middle of its history isn't zero: what's left out can't be told then.
  const gapAt = (r: SegmentRow, i: number) => {
    const at = segmentView(r.line, h, per).points;
    return !at[i] && at.slice(0, i).some(Boolean) && (lately(r) ? i <= newest : at.slice(i).some(Boolean));
  };
  const left = parts.map((s, i) => (s === null || amount[i] === null || s > amount[i]! * (1 + ROUNDING) || all.some((r) => gapAt(r, from + i)) ? null : amount[i]! - s));
  const matters = left.some((v, i) => v !== null && amount[i]! > 0 && v / amount[i]! > ROUNDING);
  return {
    from,
    periods: shown.map((p) => ({ label: p.label, end: p.end })),
    rows: all.filter((r) => inView(r) && lately(r)),
    old: all.filter((r) => inView(r) && !lately(r)),
    profit: profitAll.filter((r) => inView(r) && lately(r)),
    total: revenue.map((c, i) => (mode === "values" ? amount[i] : mode === "common" ? (amount[i] === null ? null : 1) : growth(c?.prev?.revenue?.value, amount[i]))),
    rest: !matters || mode === "growth" ? null : left.map((v, i) => (mode === "common" ? over(v, amount[i]) : v)),
    overlap,
  };
}

export interface Said {
  largest: { line: SegmentLine; share: number; year: string } | null;
  fastest: { line: SegmentLine; rate: number; share: number; from: string; to: string } | null;
  shrank: { line: SegmentLine; rate: number; from: string; to: string } | null;
}

/** The latest fiscal year's largest line, and the fastest and slowest over up to three years on one basis for all of them. */
export function segmentSays(h: SegmentHistory, fin: Fin, kind: AxisKind): Said {
  const { periods } = h.annual;
  const lines = h.lines.filter((l) => l.kind === kind && !l.item);
  const last = periods.findLastIndex((_, i) => lines.some((l) => l.annual.points[i]));
  const none: Said = { largest: null, fastest: null, shrank: null };
  if (last < 0) return none;
  const revenue = revenueAt(statementColumns(fin, "annual").actual, periods[last].end)?.cells.revenue?.value ?? null;
  const share = (l: SegmentLine) => over(l.annual.points[last]?.v, revenue);
  const material = lines.flatMap((line) => {
    const s = share(line);
    return s !== null && s >= MATERIAL ? [{ line, share: s }] : [];
  });
  if (!material.length) return none;
  const top = material.reduce((a, b) => (b.share > a.share ? b : a));
  // One stretch for every line, so "fastest" compares like with like.
  const start = Math.max(0, last - SAYS_YEARS, ...material.flatMap(({ line }) => [line.annual.points.findIndex((p) => p), ...line.annual.breaks.map((b) => b.i)]));
  const rates = start >= last ? [] : material.flatMap(({ line, share: s }) => {
    const r = over(line.annual.points[last]?.v, line.annual.points[start]?.v);
    return r !== null && r > 0 ? [{ line, share: s, rate: r ** (1 / (last - start)) - 1, from: periods[start].label, to: periods[last].label }] : [];
  });
  const fastest = rates.length ? rates.reduce((a, b) => (b.rate > a.rate ? b : a)) : null;
  const slowest = rates.length ? rates.reduce((a, b) => (b.rate < a.rate ? b : a)) : null;
  return {
    largest: { line: top.line, share: top.share, year: periods[last].label },
    fastest: fastest && fastest.rate > 0 ? fastest : null,
    shrank: slowest && slowest.rate < -ROUNDING ? slowest : null,
  };
}
