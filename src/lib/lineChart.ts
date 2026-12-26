// The geometry of a line chart over dates: its scale, the runs a line is drawn in (a missing figure
// or a break ends one: never a joined line) and the point under the pointer. Pure.
import type { Per, Series, SeriesPoint, SeriesUnit } from "./metricSeries";

export interface Scale {
  min: number;
  max: number;
  ticks: number[];
}

/** Round steps of 1, 2, 2.5 or 5 that cover the values: about `n` of them. */
export function niceScale(values: readonly number[], unit: SeriesUnit, n = 4): Scale {
  let lo = Math.min(...values);
  let hi = Math.max(...values);
  if (!values.length || !Number.isFinite(lo) || !Number.isFinite(hi)) return { min: 0, max: 1, ticks: [0, 1] };
  // Amounts start at zero, so heights compare; so do ratios unless they all sit far above it.
  const ratio = unit === "pct" || unit === "x";
  if (!ratio || lo < 0 || lo <= hi * 0.5) {
    lo = Math.min(0, lo);
    hi = Math.max(0, hi);
  }
  if (lo === hi) {
    const pad = Math.abs(lo) * 0.1 || 1;
    lo -= pad;
    hi += pad;
  }
  const raw = (hi - lo) / n;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw - mag * 1e-9)!;
  const first = Math.floor(lo / step + 1e-9);
  const last = Math.ceil(hi / step - 1e-9);
  const ticks = Array.from({ length: last - first + 1 }, (_, i) => +((first + i) * step).toPrecision(12));
  return { min: ticks[0], max: ticks[ticks.length - 1], ticks };
}

/** The stretches a line is drawn in: a period without a figure, or a break, ends one. */
export function runsOf(s: Pick<Series, "points" | "breaks">): SeriesPoint[][] {
  const stop = new Set(s.breaks.map((b) => b.i));
  const out: SeriesPoint[][] = [];
  let run: SeriesPoint[] = [];
  s.points.forEach((p, i) => {
    if ((p.value === null || stop.has(i)) && run.length) {
      out.push(run);
      run = [];
    }
    if (p.value !== null) run.push(p);
  });
  if (run.length) out.push(run);
  return out;
}

const DAY = 86_400_000;
export const timeOf = (p: Pick<SeriesPoint, "end">) => Date.parse(p.end);

/** The point nearest a date, no further than `within` days (companies close their books on different days). */
export function nearestPoint(points: readonly SeriesPoint[], t: number, within: number): SeriesPoint | null {
  let best: SeriesPoint | null = null;
  for (const p of points) if (!best || Math.abs(timeOf(p) - t) < Math.abs(timeOf(best) - t)) best = p;
  return best && Math.abs(timeOf(best) - t) <= within * DAY ? best : null;
}

/** How far apart two companies' closes can be and still be read as the same period, in days. */
export const within = (per: Per) => (per === "annual" ? 183 : 46);

/** The dates the reader stops at: the first line's periods, and where another line goes on alone. */
export function stopsOf(lines: readonly Pick<Series, "points">[], days: number): number[] {
  const out: number[] = [];
  for (const l of lines) {
    const taken = [...out];
    for (const p of l.points) {
      const t = timeOf(p);
      if (!taken.some((x) => Math.abs(x - t) <= days * DAY)) out.push(t);
    }
  }
  return out.sort((a, b) => a - b);
}

/** The first and last date any line has a period on: what the chart's width stands for. */
export function spanOf(lines: readonly Pick<Series, "points">[]): [number, number] {
  const all = lines.flatMap((l) => l.points.map(timeOf));
  return all.length ? [Math.min(...all), Math.max(...all)] : [0, 1];
}

/** Labels at the lines' ends, moved apart so none covers another: their places in percent, in the order given. */
export function spread(at: readonly number[], gap: number): number[] {
  const order = at.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  for (let k = 1; k < order.length; k++) order[k].v = Math.max(order[k].v, order[k - 1].v + gap);
  const over = (order.at(-1)?.v ?? 0) - 100;
  if (over > 0) {
    order[order.length - 1].v -= over;
    for (let k = order.length - 2; k >= 0; k--) order[k].v = Math.min(order[k].v, order[k + 1].v - gap);
  }
  const out = [...at];
  for (const o of order) out[o.i] = o.v;
  return out;
}
