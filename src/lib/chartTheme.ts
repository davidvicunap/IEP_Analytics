// The colours and type every chart we draw shares, read from the tokens in globals.css so a
// chart follows the theme. Canvas-based charts (lightweight-charts) can't read CSS variables
// themselves, so they take a resolved ChartTheme; SVG charts use the variables directly.
//
// Jobs: `line` draws the one measure (Sky); `series` are categorical, in fixed order;
// `reference` is a line that isn't data (a median, a target), in ink; `band` marks the edges
// of a range (±1 SD) in a quieter neutral; `negative` is a value below zero. Status colours
// (warn, info) are never used to draw data.

export const CHART_VARS = {
  surface: "--card",
  text: "--muted-foreground",
  grid: "--grid",
  axis: "--axis",
  line: "--chart-1",
  reference: "--chart-reference",
  band: "--chart-band",
  negative: "--chart-negative",
} as const;

export const SERIES_VARS = ["--series-1", "--series-2", "--series-3", "--series-4", "--series-5", "--series-6"] as const;

export type ChartTheme = Record<keyof typeof CHART_VARS, string> & { series: string[]; fontSize: number };

/** What a variable that's missing resolves to: visible on both themes, never mistaken for data. */
export const FALLBACK = "#888888";

/** Axis labels are the 2xs step of the type scale (11 px). */
export const CHART_FONT_SIZE = 11;

/** A theme from a reader of CSS variables (getComputedStyle in the browser, a map in tests). */
export function chartTheme(read: (name: string) => string | undefined): ChartTheme {
  const get = (name: string) => read(name)?.trim() || FALLBACK;
  const out = Object.fromEntries(Object.entries(CHART_VARS).map(([k, v]) => [k, get(v)])) as Record<keyof typeof CHART_VARS, string>;
  return { ...out, series: SERIES_VARS.map(get), fontSize: CHART_FONT_SIZE };
}

/** The theme as the page shows it now. Browser only. */
export function readChartTheme(el: Element = document.documentElement): ChartTheme {
  const style = getComputedStyle(el);
  return chartTheme((name) => style.getPropertyValue(name));
}

/**
 * A colour with transparency, for grid lines drawn over a fill. Hex colours only (#rgb or
 * #rrggbb, which is what the tokens resolve to); anything else comes back unchanged.
 */
export function withAlpha(color: string, alpha: number): string {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
  if (!m) return color;
  const hex = m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1];
  const a = Math.round(Math.min(1, Math.max(0, alpha)) * 255)
    .toString(16)
    .padStart(2, "0");
  return `#${hex.toLowerCase()}${a}`;
}
