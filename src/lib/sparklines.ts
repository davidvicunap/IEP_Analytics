// The hub's 3-month price lines: types, the batch address and the pure maths, safe to import from
// the browser. The closes come from the price store (lib/sparklinesData.ts), so a list of
// companies costs no FMP calls once the after-close refresh has stored them.
import type { DataIssue, DataSource } from "./types";

/** How far back a line goes, in calendar days (about 63 market days). */
export const SPARK_DAYS = 92;
/** Most symbols one request may ask for (the hub asks for its whole list). */
export const MAX_SPARK_BATCH = 40;

export interface SparkPoint {
  time: string;
  close: number;
}

export interface Spark {
  points: SparkPoint[];
  source: DataSource;
}

/** `not_stored`: no series yet, and this request had no first fill left (the after-close refresh stores it). */
export type SparkIssue = DataIssue | "not_stored";
export type SparkItem = { ok: true; data: Spark; fetchedAt: string } | { ok: false; error: SparkIssue };
export type SparkBatch = { items: Record<string, SparkItem> };

/** Sorted, so the same list is the same address. */
export const sparklinesUrl = (symbols: string[]) => `/api/sparklines?s=${[...symbols].sort().map(encodeURIComponent).join(",")}`;

/** The days from `SPARK_DAYS` before the last one, oldest first. */
export function lastMonths(days: readonly SparkPoint[]): SparkPoint[] {
  const last = days.at(-1);
  if (!last) return [];
  const from = new Date(Date.parse(`${last.time}T00:00:00Z`) - SPARK_DAYS * 86_400_000).toISOString().slice(0, 10);
  return days.filter((d) => d.time >= from).map((d) => ({ time: d.time, close: d.close }));
}

/** First and last close and the change between them; null with fewer than two days. */
export function sparkSummary(points: readonly SparkPoint[]): { first: SparkPoint; last: SparkPoint; change: number } | null {
  if (points.length < 2 || !(points[0].close > 0)) return null;
  const first = points[0];
  const last = points[points.length - 1];
  return { first, last, change: last.close / first.close - 1 };
}

/**
 * The SVG path of the closes in a `width` × `height` box, inset by `pad` so a 1.5 px stroke isn't
 * clipped: x evenly by market day, y from the lowest close (bottom) to the highest (top). A line
 * that doesn't move sits in the middle. Null with fewer than two days.
 */
export function sparkPath(points: readonly SparkPoint[], width: number, height: number, pad = 1.5): string | null {
  if (points.length < 2) return null;
  const closes = points.map((p) => p.close);
  const lo = Math.min(...closes);
  const hi = Math.max(...closes);
  const w = width - 2 * pad;
  const h = height - 2 * pad;
  const y = (c: number) => (hi === lo ? height / 2 : pad + h - ((c - lo) / (hi - lo)) * h);
  const r = (v: number) => Math.round(v * 100) / 100;
  return closes.map((c, i) => `${i === 0 ? "M" : "L"}${r(pad + (i / (closes.length - 1)) * w)} ${r(y(c))}`).join(" ");
}
