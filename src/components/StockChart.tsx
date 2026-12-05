"use client";

import { Suspense, useState } from "react";
import dynamic from "next/dynamic";
import { useJsonStore } from "@/lib/localStore";
import { chartEngineStore } from "@/lib/priceChartClient";
import { DeepI18n, useI18n } from "@/lib/i18n";
import PriceChart from "./chart/PriceChart";
import { buttonClass, Panel, Skeleton } from "./ui";

// TradingView's embed and its indicator menu load when it's picked, not with every stock page.
const AdvancedChart = dynamic(() => import("./chart/AdvancedChart"), { loading: () => <Skeleton className="h-[min(64vh,600px)] min-h-[400px] w-full" /> });

/**
 * The company's price chart: ours by default (daily prices from the price store, with your levels
 * and trades), TradingView's advanced chart one click away (remembered on this device). If
 * TradingView doesn't load, ours comes back with a note saying why.
 */
export default function StockChart({ symbol, exchange }: { symbol: string; exchange?: string }) {
  const { t } = useI18n();
  return (
    // Phones: edge to edge, so the chart gets the whole width instead of losing it to a card.
    <Panel title={t.chart.priceTitle} className="max-sm:-mx-4 max-sm:rounded-none max-sm:border-x-0 max-sm:px-4">
      <Suspense fallback={<Skeleton className="h-[min(60vh,540px)] min-h-[340px] w-full" />}>
        <DeepI18n>
          <Charts symbol={symbol} exchange={exchange} />
        </DeepI18n>
      </Suspense>
    </Panel>
  );
}

function Charts({ symbol, exchange }: { symbol: string; exchange?: string }) {
  const { t } = useI18n();
  const engine = useJsonStore(chartEngineStore);
  const setEngine = chartEngineStore.write;
  const [tvFailed, setTvFailed] = useState(false);
  if (engine === "tv")
    return (
      <AdvancedChart
        symbol={symbol}
        exchange={exchange}
        back={
          <button type="button" className={buttonClass("ghost", true)} onClick={() => setEngine("ours")}>
            {t.priceChart.ours}
          </button>
        }
        onError={() => {
          setTvFailed(true);
          setEngine("ours");
        }}
      />
    );
  return (
    <PriceChart
      symbol={symbol}
      notice={
        tvFailed ? (
          <p role="status" className="mt-2 text-xs text-muted-foreground">
            {t.priceChart.tvFailed}
          </p>
        ) : undefined
      }
      actions={
        <button
          type="button"
          className={buttonClass("ghost", true)}
          onClick={() => {
            setTvFailed(false);
            setEngine("tv");
          }}
        >
          {t.priceChart.advanced}
        </button>
      }
    />
  );
}
