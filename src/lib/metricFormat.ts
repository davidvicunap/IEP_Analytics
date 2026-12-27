// How a figure reads, by its unit: the same in a chart, a table of ratios, the filing panel and a board.
import { fmtBig, fmtFixed, type Lang } from "./format";
import { isDerived, METRICS } from "./metrics";
import type { Mode } from "./financialsView";
import { isKpi, isMetric, readingOf, type LineId, type SeriesUnit } from "./metricSeries";

export function fmtUnit(v: number | null, unit: SeriesUnit, lang: Lang, opts: { sign?: boolean; digits?: number } = {}): string {
  if (v === null || !Number.isFinite(v)) return "—";
  const minus = v < 0 ? "−" : "";
  if (unit === "usd") return `${minus}$${fmtBig(Math.abs(v), lang)}`;
  if (unit === "perShare") return `${minus}$${fmtFixed(Math.abs(v), lang, 2)}`;
  if (unit === "pct") return `${fmtFixed(v * 100, lang, opts.digits ?? 1, opts.sign)}%`;
  if (unit === "x") return `${fmtFixed(v, lang, 2)}×`;
  return `${minus}${fmtBig(Math.abs(v), lang)}`;
}

/** Whether a line's figures are changes, which carry their sign. */
export function isChange(line: LineId, unit: SeriesUnit, mode: Mode): boolean {
  if (unit !== "pct") return false;
  if (isKpi(line)) return true;
  if (isMetric(line) && isDerived(line)) return METRICS[line].group === "growth";
  return readingOf(line, "usd", mode) === "growth";
}

/** A line's figure as every screen prints it: changes with their sign, and whole percentages as the report's text gives them. */
export function fmtLine(line: LineId, v: number | null, unit: SeriesUnit, mode: Mode, lang: Lang): string {
  const whole = isKpi(line) && v !== null && Math.abs(v * 100 - Math.round(v * 100)) < 1e-6;
  return fmtUnit(v, unit, lang, { sign: isChange(line, unit, mode), digits: whole ? 0 : 1 });
}

const BIG: [number, string][] = [
  [1e12, "T"],
  [1e9, "B"],
  [1e6, "M"],
  [1e3, "K"],
];

/** An axis tick: no more digits than the step between ticks needs. */
export function fmtTick(v: number, unit: SeriesUnit, lang: Lang, step: number): string {
  if (unit === "pct") return `${fmtFixed(v * 100, lang, step < 0.0099 ? 1 : 0)}%`;
  if (unit === "x") return `${fmtFixed(v, lang, step < 1 ? 1 : 0)}×`;
  const minus = v < 0 ? "−" : "";
  if (unit === "perShare") return `${minus}$${fmtFixed(Math.abs(v), lang, step < 1 ? 2 : 0)}`;
  const [div, letter] = BIG.find(([n]) => Math.abs(v) >= n) ?? [1, ""];
  const n = Math.abs(v) / div;
  return `${minus}${unit === "usd" ? "$" : ""}${fmtFixed(n, lang, Number.isInteger(+n.toFixed(6)) ? 0 : 1)}${letter}`;
}
