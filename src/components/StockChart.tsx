"use client";

import { Suspense, useState } from "react";
import dynamic from "next/dynamic";
import { useJsonStore } from "@/lib/localStore";
import { chartEngineStore } from "@/lib/priceChartClient";
import { DeepI18n, useI18n } from "@/lib/i18n";
import ChartSkeleton from "./chart/ChartSkeleton";
import PriceChart from "./chart/PriceChart";
import { buttonClass, Skeleton } from "./ui";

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
    <section aria-labelledby="price-title">
      <h2 id="price-title" className="sr-only">
        {t.chart.priceTitle}
      </h2>
      <Suspense fallback={<ChartSkeleton />}>
        <DeepI18n>
          <Charts symbol={symbol} exchange={exchange} />
        </DeepI18n>
      </Suspense>
    </section>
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
