"use client";

// Our chart's style and indicators in this browser, following your account like the other settings.
import { useSyncExternalStore } from "react";
import { DEFAULT_PRICE_CHART, parseChartEngine, parsePriceChart, type ChartEngine, type PriceChartPrefs } from "./priceChartPrefs";
import { createJsonStore } from "./localStore";

export const priceChartStore = createJsonStore<PriceChartPrefs>("iep.pricechart", parsePriceChart, DEFAULT_PRICE_CHART, "pricechart");

/** The stock page's chart, remembered on this device: TradingView for those who pick it, ours otherwise. */
export const chartEngineStore = createJsonStore<ChartEngine>("iep.chartengine", parseChartEngine, "ours");

export function usePriceChartPrefs(): PriceChartPrefs {
  return useSyncExternalStore(priceChartStore.subscribe, priceChartStore.read, () => DEFAULT_PRICE_CHART);
}
