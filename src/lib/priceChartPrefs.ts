// Our chart's saved choices (style, indicators) and which chart the stock page draws, apart from
// the chart's model so the settings sync that every page loads doesn't carry the indicator maths.
// Synced like the other settings: pref key "pricechart".

export const MA_LENGTHS = [20, 50, 200] as const;
export const PRICE_STUDIES = ["sma20", "sma50", "sma200", "ema20", "ema50", "ema200", "rsi"] as const;
export type PriceStudy = (typeof PRICE_STUDIES)[number];
export type ChartStyle = "candles" | "line";

export interface PriceChartPrefs {
  style: ChartStyle;
  studies: PriceStudy[];
}
export const DEFAULT_PRICE_CHART: PriceChartPrefs = { style: "candles", studies: [] };

export function parsePriceChart(raw: unknown): PriceChartPrefs {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return DEFAULT_PRICE_CHART;
  const r = raw as Record<string, unknown>;
  const picked = new Set(Array.isArray(r.studies) ? r.studies : []);
  return {
    style: r.style === "line" ? "line" : "candles",
    studies: PRICE_STUDIES.filter((s) => picked.has(s)),
  };
}

/** Which chart draws a company's daily prices: ours, or TradingView's advanced chart. */
export type ChartEngine = "ours" | "tv";
export const parseChartEngine = (raw: unknown): ChartEngine => (raw === "tv" ? "tv" : "ours");

export const isDefaultPriceChart = (p: PriceChartPrefs) => p.style === DEFAULT_PRICE_CHART.style && p.studies.length === 0;

export function toggleStudy(p: PriceChartPrefs, s: PriceStudy): PriceChartPrefs {
  const on = p.studies.includes(s);
  return parsePriceChart({ ...p, studies: on ? p.studies.filter((x) => x !== s) : [...p.studies, s] });
}
