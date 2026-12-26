// Boards of saved charts: what one holds, how it changes and what is new on it. A saved chart is a
// question, not a picture: the company, the line, the lines beside it and how it reads. Opening the
// board asks it again, so a new filing shows by itself, and is marked until you've seen it. Pure;
// boards follow your account like the saved screens (lib/prefs.ts).
import type { Mode } from "./financialsView";
import { linesOfChart, readLineId, readVs, writeVs, TICKER, type ChartAsk, type LineId, type Per } from "./metricSeries";

export interface SavedChart {
  symbol: string;
  line: LineId;
  /** The lines beside it, as the address writes them (`writeVs`). */
  vs: string;
  per: Per;
  years: "5" | "10" | "all";
  mode: Mode;
  /** The line's name when it was saved: what to call it until the company's figures are in. */
  label: string;
  /** Each line's newest period when you last looked, in the chart's order: "2026-06-30,2026-09-30". */
  seen: string;
}

export interface Board {
  name: string;
  charts: SavedChart[];
}

export const MAX_BOARDS = 10;
export const MAX_CHARTS = 12;
const NAME = 40;

export const cleanName = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, NAME);
/** Two saved charts are the same one when they ask the same thing. */
export const chartKey = (c: Omit<SavedChart, "label" | "seen">) => [c.symbol, c.line, c.vs, c.per, c.years, c.mode].join("|");
export const askOf = (c: Pick<SavedChart, "line" | "vs">): ChartAsk => ({ line: c.line, vs: readVs(c.vs) });

const SEEN = /^(\d{4}-\d{2}-\d{2})?(,(\d{4}-\d{2}-\d{2})?){0,4}$/;

function parseChart(raw: unknown): SavedChart | null {
  if (!raw || typeof raw !== "object") return null;
  const c = raw as Record<string, unknown>;
  const line = typeof c.line === "string" ? readLineId(c.line) : null;
  if (!line || typeof c.symbol !== "string" || !TICKER.test(c.symbol)) return null;
  return {
    symbol: c.symbol,
    line,
    vs: typeof c.vs === "string" ? writeVs(readVs(c.vs)) : "",
    per: c.per === "quarterly" || c.per === "ttm" ? c.per : "annual",
    years: c.years === "5" || c.years === "all" ? c.years : "10",
    mode: c.mode === "common" || c.mode === "growth" ? c.mode : "values",
    label: typeof c.label === "string" ? c.label.slice(0, 120) : "",
    seen: typeof c.seen === "string" && SEEN.test(c.seen) ? c.seen : "",
  };
}

/** Boards as the app can read them; two with one name are one board, and a chart is on it once. */
export function parseBoards(raw: unknown): Board[] {
  if (!Array.isArray(raw)) return [];
  const out: Board[] = [];
  for (const x of raw) {
    if (!x || typeof x !== "object") continue;
    const { name, charts } = x as Record<string, unknown>;
    if (typeof name !== "string" || !Array.isArray(charts)) continue;
    const n = cleanName(name);
    if (!n) continue;
    let board = out.find((b) => b.name === n);
    if (!board) {
      if (out.length >= MAX_BOARDS) continue;
      out.push((board = { name: n, charts: [] }));
    }
    for (const c of charts.map(parseChart)) if (c && board.charts.length < MAX_CHARTS && !board.charts.some((o) => chartKey(o) === chartKey(c))) board.charts.push(c);
  }
  return out;
}

/** Puts a chart on a board, making the board if there is none by that name. */
export function addChart(boards: readonly Board[], name: string, chart: SavedChart): { boards: Board[] } | { full: "board" | "boards" } {
  const n = cleanName(name);
  const at = boards.findIndex((b) => b.name === n);
  if (at < 0) return boards.length >= MAX_BOARDS ? { full: "boards" } : { boards: [...boards, { name: n, charts: [chart] }] };
  const b = boards[at];
  if (b.charts.some((c) => chartKey(c) === chartKey(chart))) return { boards: [...boards] };
  if (b.charts.length >= MAX_CHARTS) return { full: "board" };
  return { boards: boards.with(at, { ...b, charts: [...b.charts, chart] }) };
}

const onBoard = (boards: readonly Board[], name: string, change: (charts: SavedChart[]) => SavedChart[]): Board[] => boards.map((b) => (b.name === name ? { ...b, charts: change(b.charts) } : b));

export const removeChart = (boards: readonly Board[], name: string, key: string) => onBoard(boards, name, (cs) => cs.filter((c) => chartKey(c) !== key));

/** Puts a chart back where it was (undoing a removal). */
export const insertChart = (boards: readonly Board[], name: string, chart: SavedChart, at: number) => onBoard(boards, name, (cs) => (cs.some((c) => chartKey(c) === chartKey(chart)) ? cs : cs.toSpliced(at, 0, chart)));

export function moveChart(boards: readonly Board[], name: string, key: string, by: 1 | -1): Board[] {
  return onBoard(boards, name, (cs) => {
    const i = cs.findIndex((c) => chartKey(c) === key);
    const to = i + by;
    if (i < 0 || to < 0 || to >= cs.length) return cs;
    const out = [...cs];
    [out[i], out[to]] = [out[to], out[i]];
    return out;
  });
}

/** A new name, or null when it's empty or another board has it. */
export function renameBoard(boards: readonly Board[], from: string, to: string): Board[] | null {
  const n = cleanName(to);
  if (!n || (n !== from && boards.some((b) => b.name === n))) return null;
  return boards.map((b) => (b.name === from ? { ...b, name: n } : b));
}

/** The board a chart is on, if any. */
export const boardOf = (boards: readonly Board[], key: string): string | null => boards.find((b) => b.charts.some((c) => chartKey(c) === key))?.name ?? null;

/** The newest periods as they are written, in the order of the chart's lines (empty while a line isn't in). */
export const seenOf = (ends: readonly (string | null)[]): string => ends.map((e) => e ?? "").join(",");

/** The lines with a period you hadn't seen (none the first time: there's nothing to compare with). */
export function newSince(seen: string, ends: readonly (string | null)[]): number[] {
  const was = seen.split(",");
  return ends.flatMap((e, i) => (e && was[i] && e > was[i] ? [i] : []));
}

/** What to remember after a look: a line that didn't load keeps what it had. */
export function markSeen(boards: readonly Board[], name: string, key: string, ends: readonly (string | null)[]): Board[] | null {
  let changed = false;
  const out = onBoard(boards, name, (cs) =>
    cs.map((c) => {
      if (chartKey(c) !== key) return c;
      const was = c.seen.split(",");
      const seen = seenOf(ends.map((e, i) => (e && (!was[i] || e > was[i]) ? e : was[i] || null)));
      if (seen === c.seen) return c;
      changed = true;
      return { ...c, seen };
    }),
  );
  return changed ? out : null;
}

export const linesOfSaved = (c: SavedChart) => linesOfChart(c.symbol, askOf(c));
