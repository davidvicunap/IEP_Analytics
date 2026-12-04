"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ColorType, LineSeries, LineStyle, createChart } from "lightweight-charts";
import { readChartTheme, withAlpha } from "@/lib/chartTheme";

/** 5-year line of one multiple with its median and ±1 standard deviation band. */
export default function MultipleChart({
  points,
  median,
  mean,
  sd,
  labels,
  format,
  summary,
}: {
  points: { date: string; value: number }[];
  median: number;
  mean: number;
  sd: number;
  labels: { median: string; plus: string; minus: string };
  format: (v: number) => string;
  summary: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const captionId = useId();
  const [themeV, setThemeV] = useState(0);
  useEffect(() => {
    const bump = () => setThemeV((x) => x + 1);
    window.addEventListener("iep-theme", bump);
    return () => window.removeEventListener("iep-theme", bump);
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el || points.length === 0) return;
    const c = readChartTheme();
    const chart = createChart(el, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: c.surface }, textColor: c.text, fontSize: c.fontSize, attributionLogo: true },
      grid: { vertLines: { color: withAlpha(c.grid, 0.33) }, horzLines: { color: withAlpha(c.grid, 0.33) } },
      rightPriceScale: { borderColor: c.axis },
      timeScale: { borderColor: c.axis, fixLeftEdge: true, fixRightEdge: true },
      localization: { priceFormatter: format },
      handleScroll: { vertTouchDrag: false },
    });
    // The multiple is the data (Sky); its median is a reference in ink and ±1 SD the edges of a
    // band in a quieter neutral, so nothing reads as a warning.
    const line = chart.addSeries(LineSeries, { color: c.line, lineWidth: 2, priceLineVisible: false });
    line.setData(points.map((p) => ({ time: p.date, value: p.value })));
    line.createPriceLine({ price: median, color: c.reference, lineWidth: 1, lineStyle: LineStyle.Solid, axisLabelVisible: true, title: labels.median });
    if (sd > 0) {
      line.createPriceLine({ price: mean + sd, color: c.band, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: labels.plus });
      line.createPriceLine({ price: mean - sd, color: c.band, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: labels.minus });
    }
    chart.timeScale().fitContent();
    return () => chart.remove();
  }, [points, median, mean, sd, labels, format, themeV]);

  // A figure, not role="img": the chart holds a focusable attribution link.
  return (
    <figure aria-labelledby={captionId} className="m-0">
      <div ref={ref} className="h-[300px] w-full" />
      <figcaption id={captionId} className="sr-only">
        {summary}
      </figcaption>
    </figure>
  );
}
