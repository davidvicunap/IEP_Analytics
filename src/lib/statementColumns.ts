// The columns a statement shows and the figure picked in them. Pure, so the table and the filing
// panel beside it read the same period from the same address (`line=` and `back=`).
import type { FinancialsPayload } from "./financials";
import { change, commonBase, type Mode } from "./financialsView";
import { metricValue, type Figures } from "./metrics";
import type { Cell, LineKey, Period, StatementKey } from "./secFinancials";
import type { Per } from "./metricSeries";
import { checkColumn, ttmAt, ttmColumn, type Column } from "./statements";
import type { Years } from "./desk";

export interface DisplayColumn {
  period: Period;
  /** A period a filing reports, or the twelve months to a quarter's end. */
  kind: "actual" | "ttm";
  cells: Column;
  /** What the growth reading compares with: the year before, or the same quarter a year earlier. */
  prev: Column | null;
  checks: ReturnType<typeof checkColumn> | null;
}

export interface Columns {
  /** Every period of the view, oldest first: years, quarters, or the twelve months to each quarter. */
  actual: DisplayColumn[];
  /** The last 12 months, when they end after the last fiscal year (beside the years only). */
  ttm: DisplayColumn | null;
}

const DAY = 86_400_000;
/** 52 and 53-week years included. */
const yearApart = (a: string, b: string) => {
  const d = (Date.parse(b) - Date.parse(a)) / DAY;
  return d > 340 && d < 390;
};

const columnOf = (lines: Partial<Record<LineKey, Cell[]>>, i: number): Column => {
  const out: Column = {};
  for (const [k, list] of Object.entries(lines) as [LineKey, Cell[]][]) out[k] = list[i];
  return out;
};

/** Every period (growth needs the one before the first shown), then the last 12 months. */
export function statementColumns(fin: Pick<FinancialsPayload, "annual" | "quarterly">, per: Per): Columns {
  if (per === "ttm") {
    const q = fin.quarterly;
    const at = q.periods.map((_, i) => ttmAt(q, i));
    const actual = at.flatMap((c, i): DisplayColumn[] => {
      if (!c) return [];
      const back = at[i - 4];
      return [{ period: c.period, kind: "ttm", cells: c.cells, prev: back && yearApart(back.period.end, c.period.end) ? back.cells : null, checks: checkColumn(c.cells) }];
    });
    return { actual, ttm: null };
  }
  const set = per === "annual" ? fin.annual : fin.quarterly;
  const actual = set.periods.map((p, i): DisplayColumn => {
    const cells = columnOf(set.lines, i);
    const back = per === "annual" ? i - 1 : i - 4;
    const prev = back >= 0 && yearApart(set.periods[back].end, p.end) ? columnOf(set.lines, back) : null;
    return { period: p, kind: "actual", cells, prev, checks: checkColumn(cells) };
  });
  const t = per === "annual" ? ttmColumn(fin.quarterly, fin.annual.periods.at(-1)?.end ?? null) : null;
  return { actual, ttm: t ? { period: t.period, kind: "ttm", cells: t.cells, prev: null, checks: checkColumn(t.cells) } : null };
}

/** The columns on screen: the last 5 or 10 years (or their quarters), or all, then the last 12 months. */
export function shownColumns(c: Columns, per: Per, years: Years): DisplayColumn[] {
  const shown = years === "all" ? c.actual : c.actual.slice(-Number(years) * (per === "annual" ? 1 : 4));
  return c.ttm ? [...shown, c.ttm] : shown;
}

/** How the address names a column: periods back from the newest, or "ttm". */
export const backOf = (c: Columns, col: DisplayColumn): number | "ttm" => (col === c.ttm ? "ttm" : c.actual.length - 1 - c.actual.indexOf(col));

export interface Figure {
  line: LineKey;
  column: DisplayColumn;
  cell: Cell;
  /** Against the year before (or the same quarter a year earlier); null when there is none. */
  change: number | null;
  /** Share of the period's revenue (or total assets); null for the base itself, per-share and share-count lines. */
  share: number | null;
}

const NO_SHARE = new Set<LineKey>(["epsDiluted", "dilutedShares"]);

/** One line in one column, with what it is measured against. */
export function figureIn(column: DisplayColumn, line: LineKey, statement: StatementKey): Figure | null {
  const cell = column.cells[line];
  if (!cell || cell.value === null) return null;
  const base = commonBase(statement);
  const b = column.cells[base]?.value ?? null;
  return {
    line,
    column,
    cell,
    change: column.prev ? change(column.prev[line]?.value, cell.value) : null,
    share: line === base || NO_SHARE.has(line) || !b || b <= 0 ? null : cell.value / b,
  };
}

/**
 * The figure an address names. A company with fewer periods, without a last-12-months column or
 * without that line in that period answers with the nearest one it has: its newest.
 */
export function pickFigure(c: Columns, line: LineKey, back: number | "ttm", statement: StatementKey): Figure | null {
  const asked = back === "ttm" ? c.ttm : c.actual[c.actual.length - 1 - back];
  const hit = asked ? figureIn(asked, line, statement) : null;
  if (hit) return hit;
  for (let i = c.actual.length - 1; i >= 0; i--) {
    const f = figureIn(c.actual[i], line, statement);
    if (f) return f;
  }
  return null;
}

/** The same line in every period, newest first: what the panel lists under a figure. */
export function lineHistory(c: Columns, line: LineKey, statement: StatementKey, max = 10): Figure[] {
  return [...c.actual]
    .reverse()
    .map((col) => figureIn(col, line, statement))
    .filter((f): f is Figure => f !== null)
    .slice(0, max);
}

/** A column as the catalogue reads a period (lib/metrics.ts): its lines, and those of the year before. */
export function columnFigures(c: Column, prev: Column | null = null): Figures {
  const read = (x: Column) => (k: LineKey) => x[k]?.value ?? null;
  return { at: read(c), before: prev && read(prev) };
}

type Margin = "gross" | "operating" | "net";
const MARGIN_KEY = { gross: "grossMargin", operating: "operatingMargin", net: "netMargin" } as const;

/** Margin = line ÷ revenue; gross profit falls back to revenue − cost of revenue. */
export const marginOf = (c: Column, margin: Margin): number | null => metricValue(MARGIN_KEY[margin], columnFigures(c));

export type { Mode };
