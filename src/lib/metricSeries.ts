// One line over time: what a chart draws, a table prints and a saved chart remembers. A line is a
// metric of the catalogue (lib/metrics.ts), a segment, region or product line (lib/segmentHistory.ts)
// or a figure the company gives in its reports' text (lib/companyKpis.ts), for one company, by
// year, by quarter or over the last 12 months. The tables and the chart above them build their
// figures here, so both show the same one. Pure.
import type { FinancialsPayload } from "./financials";
import type { Mode } from "./financialsView";
import { appliesTo, DERIVED_KEYS, growth, isDerived, METRICS, metricValue, over, unitOf, type MetricKey, type Unit } from "./metrics";
import { DERIVED, LINES, type LineKey } from "./secFinancials";
import { LINE_KINDS, rolling, type HistoryPeriod, type LineBreak, type LineKind, type SegmentHistory, type SegmentLine } from "./segmentHistory";
import type { KpiLine } from "./companyKpis";
import { columnFigures, statementColumns, type DisplayColumn } from "./statementColumns";

export type Per = "annual" | "quarterly" | "ttm";
export type SegmentId = `${LineKind}:${string}`;
export type KpiId = `kpi:${string}`;
/** A line's name in an address: "revenue", "roic", "segments:IntelligentCloudMember", "kpi:azure-growth". */
export type LineId = MetricKey | SegmentId | KpiId;

/** The lines one chart holds: the one asked for and up to four beside it. */
export const MAX_LINES = 5;

/** A line beside the charted one: another company's (`symbol`), another line (`line`), or both. */
export interface VsLine {
  symbol: string | null;
  line: LineId | null;
}
export interface ChartAsk {
  line: LineId;
  /** In order; null where one was taken out, so the others keep their colours. */
  vs: (VsLine | null)[];
}

const METRIC_KEYS = new Set<string>([...LINES.map((l) => l.key), ...DERIVED.map((d) => d.key), ...DERIVED_KEYS]);
const STATEMENT_KEYS = new Set<string>([...LINES.map((l) => l.key), ...DERIVED.map((d) => d.key)]);
const SEGMENT = new RegExp(`^(${LINE_KINDS.join("|")}):[A-Za-z_][\\w.:-]{0,99}$`);
const KPI = /^kpi:[a-z0-9][a-z0-9-]{0,79}$/;
export const TICKER = /^[A-Z][A-Z.\-]{0,9}$/;

export const isMetric = (l: LineId): l is MetricKey => METRIC_KEYS.has(l);
/** A line of the statements themselves, tagged in the filing (or free cash flow, from two of them). */
export const isStatementLine = (l: LineId): l is LineKey => STATEMENT_KEYS.has(l);
export const isSegment = (l: LineId): l is SegmentId => SEGMENT.test(l);
export const isKpi = (l: LineId): l is KpiId => KPI.test(l);

export const readLineId = (raw: string | null | undefined): LineId | null => (raw && (METRIC_KEYS.has(raw) || SEGMENT.test(raw) || KPI.test(raw)) ? (raw as LineId) : null);

/** "KO", "~operatingIncome", "KO~segments:LatinAmericaMember", with an empty place where one was taken out. */
export function readVs(raw: string | null | undefined): (VsLine | null)[] {
  if (!raw) return [];
  const out = raw
    .split(",")
    .slice(0, MAX_LINES - 1)
    .map((part): VsLine | null => {
      const [sym, line] = part.split("~", 2);
      const symbol = sym ? sym.toUpperCase() : null;
      if (symbol && !TICKER.test(symbol)) return null;
      const id = readLineId(line);
      if (line !== undefined && !id) return null;
      return symbol || id ? { symbol, line: id } : null;
    });
  while (out.length && out.at(-1) === null) out.pop();
  return out;
}

export function writeVs(vs: readonly (VsLine | null)[]): string {
  const parts = vs.map((v) => (v ? `${v.symbol ?? ""}${v.line ? `~${v.line}` : ""}` : ""));
  while (parts.length && !parts.at(-1)) parts.pop();
  return parts.join(",");
}

/** The lines of a chart, each with its company and its place (its colour): the asked one first. */
export function linesOfChart(symbol: string, ask: ChartAsk): { symbol: string; line: LineId; slot: number }[] {
  const out = [{ symbol, line: ask.line, slot: 0 }];
  ask.vs.forEach((v, i) => {
    if (!v) return;
    const next = { symbol: v.symbol ?? symbol, line: v.line ?? ask.line, slot: i + 1 };
    if (!out.some((x) => x.symbol === next.symbol && x.line === next.line)) out.push(next);
  });
  return out;
}

/** Puts a line in the first free place, or null when the chart is full or already has it. */
export function addVs(symbol: string, ask: ChartAsk, add: VsLine): (VsLine | null)[] | null {
  const v: VsLine = { symbol: add.symbol === symbol ? null : add.symbol, line: add.line === ask.line ? null : add.line };
  const lines = linesOfChart(symbol, ask);
  const same = { symbol: v.symbol ?? symbol, line: v.line ?? ask.line };
  if (lines.some((x) => x.symbol === same.symbol && x.line === same.line)) return null;
  const vs = [...ask.vs];
  const free = vs.indexOf(null);
  if (free >= 0) vs[free] = v;
  else if (vs.length < MAX_LINES - 1) vs.push(v);
  else return null;
  return vs;
}

export type SeriesUnit = Unit | "count";

export interface SeriesPoint {
  /** The company's own name for the period ("FY2026", "Q1 FY2027"). */
  label: string;
  end: string;
  value: number | null;
  /** The report the figure comes from. */
  accn: string | null;
  /** Worked out rather than given: a fourth quarter, a difference, a sum of quarters, a ratio. */
  derived: boolean;
  /** How many periods back from the newest, as the address names it. */
  back: number;
  /** The words it was read from (a figure from a report's text). */
  quote?: string;
  /** Where they are in the report. */
  block?: number;
}

export interface Series {
  symbol: string;
  line: LineId;
  unit: SeriesUnit;
  points: SeriesPoint[];
  breaks: LineBreak[];
}

/** What a reading does to a line's unit: growth is a percentage of anything but a ratio, shares only of dollars. */
export function readingOf(line: LineId, unit: SeriesUnit, mode: Mode): Mode {
  if (mode === "growth") return unit === "pct" || unit === "x" ? "values" : "growth";
  if (mode === "common") return unit === "usd" && line !== "revenue" && line !== "totalAssets" ? "common" : "values";
  return "values";
}

const ASSET_LINES = new Set<LineId>(["cash", "shortTermInvestments", "receivables", "inventory", "currentAssets", "ppe", "currentLiabilities", "currentDebt", "longTermDebt", "totalLiabilities", "retainedEarnings", "equity", "netDebt"]);
/** What an amount is a share of: total assets for a balance, else revenue. */
export const baseOf = (line: LineId): "revenue" | "totalAssets" => (ASSET_LINES.has(line) ? "totalAssets" : "revenue");

/** One metric in one column, as it reads: the value, its share of revenue or assets, or its growth on a year before. */
export function metricIn(col: DisplayColumn, line: MetricKey, mode: Mode): number | null {
  const now = columnFigures(col.cells, col.prev);
  const v = metricValue(line, now);
  const reading = readingOf(line, unitOf(line), mode);
  if (reading === "values") return v;
  if (reading === "common") return over(v, now.at(baseOf(line)));
  return now.before ? growth(metricValue(line, { at: now.before, before: null }), v) : null;
}

type Fin = Pick<FinancialsPayload, "symbol" | "annual" | "quarterly"> & Partial<Pick<FinancialsPayload, "type">>;

/** Whether a metric says something about this company over this kind of period. */
export function usable(line: MetricKey, type: FinancialsPayload["type"] | undefined, per: Per): boolean {
  if (!isDerived(line)) return true;
  return (!type || appliesTo(line, type)) && !(per === "quarterly" && METRICS[line].fullYear);
}

/** A metric for every period, oldest first. */
export function metricLine(fin: Fin, line: MetricKey, per: Per, mode: Mode): Series {
  const reading = readingOf(line, unitOf(line), mode);
  const { actual } = statementColumns(fin, per);
  const ok = usable(line, fin.type, per);
  const points = actual.map((c, i): SeriesPoint => {
    const cell = isStatementLine(line) ? c.cells[line] : undefined;
    return {
      label: c.period.label,
      end: c.period.end,
      value: ok ? metricIn(c, line, mode) : null,
      accn: cell?.accn ?? c.period.accn ?? null,
      derived: isDerived(line) || !!cell?.derived,
      back: actual.length - 1 - i,
    };
  });
  return { symbol: fin.symbol, line, unit: reading === "values" ? unitOf(line) : "pct", points, breaks: [] };
}

/** The view of a segment line for a kind of period. */
export const segmentView = (l: SegmentLine, h: SegmentHistory, per: Per) => (per === "annual" ? l.annual : per === "quarterly" ? l.quarterly : rolling(l.quarterly, h.quarterly.periods));

/** A segment, region or product line for every period; its share is of the company's revenue then, and a segment's operating income is read against the segment's own revenue (its margin). */
export function segmentLine(symbol: string, h: SegmentHistory, id: SegmentId, per: Per, mode: Mode, fin?: Fin | null): Series | null {
  const l = h.lines.find((x) => x.id === id);
  if (!l) return null;
  const { periods } = per === "annual" ? h.annual : h.quarterly;
  const view = segmentView(l, h, per);
  const sales = l.kind === "profit" ? h.lines.find((x) => x.kind === "segments" && x.member === l.member) : undefined;
  const own = sales && segmentView(sales, h, per);
  const revenue = new Map(
    mode !== "common" ? [] : l.kind === "profit" ? periods.map((p, i) => [p.end, own?.points[i]?.v ?? null] as const) : fin ? statementColumns(fin, per).actual.map((c) => [c.period.end, c.cells.revenue?.value ?? null] as const) : [],
  );
  const reading = readingOf(id, "usd", mode);
  const points = periods.map((p, i): SeriesPoint => {
    const x = view.points[i];
    const value = !x ? null : reading === "growth" ? growth(x.base, x.v) : reading === "common" ? over(x.v, revenue.get(p.end)) : x.v;
    return { label: p.label, end: p.end, value, accn: x?.accn ?? null, derived: !!x?.how || per === "ttm", back: periods.length - 1 - i };
  });
  return { symbol, line: id, unit: reading === "values" ? "usd" : "pct", points, breaks: view.breaks };
}

export interface KpiHistory {
  annual: { periods: HistoryPeriod[] };
  quarterly: { periods: HistoryPeriod[] };
  lines: KpiLine[];
}

/** Reports' text gives quarters and years, never twelve months to a quarter: those read by year. */
export const kpiPer = (per: Per): "annual" | "quarterly" => (per === "quarterly" ? "quarterly" : "annual");

/** A figure the company gives in words, for every period a report gives it. */
export function kpiLine(symbol: string, k: KpiHistory, id: KpiId, per: Per): Series | null {
  const l = k.lines.find((x) => x.id === id);
  if (!l) return null;
  const { periods } = k[kpiPer(per)];
  const view = l[kpiPer(per)];
  const points = periods.map((p, i): SeriesPoint => {
    const x = view.points[i];
    return { label: p.label, end: p.end, value: x?.v ?? null, accn: x?.accn ?? null, derived: false, back: periods.length - 1 - i, quote: x?.q, block: x?.b };
  });
  return { symbol, line: id, unit: l.unit, points, breaks: view.breaks };
}

/** The last `years` years of a line (or all), without the empty periods before its first figure. */
export function shownPoints(s: Series, per: Per, years: "5" | "10" | "all"): Series {
  const max = years === "all" ? s.points.length : Number(years) * (per === "annual" ? 1 : 4);
  const from = Math.max(0, s.points.length - max, s.points.findIndex((p) => p.value !== null));
  return { ...s, points: s.points.slice(from), breaks: s.breaks.filter((b) => b.i > from).map((b) => ({ ...b, i: b.i - from })) };
}
