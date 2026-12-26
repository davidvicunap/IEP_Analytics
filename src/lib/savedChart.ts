// From a chart on screen to the one a board keeps (lib/boards.ts), and what its lines' newest
// periods are. Pure.
import { seenOf, type SavedChart } from "./boards";
import type { Reading } from "./desk";
import { writeVs, type ChartAsk, type Series, type SeriesPoint } from "./metricSeries";

export const newestPoint = (s: Series): SeriesPoint | null => s.points.findLast((p) => p.value !== null) ?? null;

/** Each line's newest period with a figure, null while it isn't in. */
export const newestEnds = (lines: readonly ({ status: "ok"; series: Series } | { status: string })[]): (string | null)[] => lines.map((l) => ("series" in l ? (newestPoint(l.series)?.end ?? null) : null));

export const savedFrom = (symbol: string, ask: ChartAsk, r: Reading, label: string, ends: readonly (string | null)[]): SavedChart => ({
  symbol,
  line: ask.line,
  vs: writeVs(ask.vs),
  per: r.per,
  years: r.years,
  mode: r.mode,
  label: label.slice(0, 120),
  seen: seenOf(ends),
});
