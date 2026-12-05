"use client";

import { fill, useI18n } from "@/lib/i18n";
import { widgetStudies } from "@/lib/chartStudies";
import { useChartStudies } from "@/lib/chartStudiesClient";
import ChartStudiesMenu from "../ChartStudiesMenu";
import TradingViewWidget, { tvSymbol, useResolvedTheme } from "../TradingViewWidget";

/** TradingView's chart, opening with the indicators you saved for it. */
export default function AdvancedChart({ symbol, exchange, back, onError }: { symbol: string; exchange?: string; back: React.ReactNode; onError: () => void }) {
  const { t, lang } = useI18n();
  const theme = useResolvedTheme();
  const studies = useChartStudies();
  const tv = tvSymbol(symbol, exchange);
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-end gap-2">
        <ChartStudiesMenu />
        {back}
      </div>
      <TradingViewWidget
        widget="advanced-chart"
        heightClass="h-[min(64vh,600px)] min-h-[400px]"
        fullscreen={{ enter: t.chart.fullscreen, exit: t.chart.exitFullscreen }}
        title={fill(t.chart.tvTitle, { s: symbol })}
        attribution={fill(t.chart.tvAttribution, { s: symbol })}
        attributionHref={`https://www.tradingview.com/symbols/${tv.replace(":", "-")}/`}
        onError={onError}
        config={{
          autosize: true,
          symbol: tv,
          interval: "D",
          timezone: "America/New_York",
          theme,
          style: "1",
          locale: lang,
          allow_symbol_change: false,
          withdateranges: true,
          hide_side_toolbar: false,
          details: false,
          hotlist: false,
          calendar: false,
          save_image: true,
          studies: widgetStudies(studies),
          support_host: "https://www.tradingview.com",
        }}
      />
      <p className="mt-2 text-xs text-muted-foreground">{t.chart.tvHelp}</p>
    </>
  );
}
