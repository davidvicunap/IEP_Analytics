"use client";

// The lines a chart can put beside the charted one: the company's own, with figures, that read in
// the same unit.
import { useMemo } from "react";
import type { DeskState } from "@/lib/desk";
import type { FinancialsPayload } from "@/lib/financials";
import type { Mode } from "@/lib/financialsView";
import { STATEMENT_ROWS } from "@/lib/financialsView";
import { useI18n } from "@/lib/i18n";
import { DERIVED_KEYS, METRICS, METRIC_GROUPS, unitOf, type MetricKey } from "@/lib/metrics";
import { isMetric, readingOf, usable, type LineId, type Per, type SeriesUnit } from "@/lib/metricSeries";
import type { LineGroup } from "./ChartAbove";
import { shortName, useLineNames } from "./useLines";

/** A metric's unit once read this way. */
const unitRead = (k: MetricKey, mode: Mode): SeriesUnit => (readingOf(k, unitOf(k), mode) === "values" ? unitOf(k) : "pct");

/** Every metric with that unit, by statement and by kind of ratio. */
export function metricGroups(fin: FinancialsPayload, unit: SeriesUnit, per: Per, mode: Mode, texts: { statements: Record<string, string>; groups: Record<string, string>; name: (k: string) => string }): LineGroup[] {
  const has = (k: MetricKey) => unitRead(k, mode) === unit && usable(k, fin.type, per);
  const reported = (k: string) => (fin.annual.lines as Record<string, { value: number | null }[] | undefined>)[k]?.some((c) => c.value !== null) ?? false;
  return [
    ...(["income", "balance", "cashflow"] as const).map((s) => ({ label: texts.statements[s], lines: STATEMENT_ROWS[s].filter((r) => reported(r.key) && has(r.key)).map((r) => ({ id: r.key as LineId, label: texts.name(r.key) })) })),
    ...METRIC_GROUPS.map((g) => ({ label: texts.groups[g], lines: DERIVED_KEYS.filter((k) => METRICS[k].group === g && has(k)).map((k) => ({ id: k as LineId, label: shortName(texts.name(k)) })) })),
  ].filter((g) => g.lines.length > 0);
}

/** What can join the chart on screen when it shows a metric. */
export function useMetricOptions(fin: FinancialsPayload | null, desk: Pick<DeskState, "chart" | "per" | "mode">): LineGroup[] {
  const { t } = useI18n();
  const names = useLineNames();
  const { chart, per, mode } = desk;
  return useMemo(() => {
    if (!fin || !chart || !isMetric(chart.line)) return [];
    return metricGroups(fin, unitRead(chart.line, mode), per, mode, { statements: t.fin.statements, groups: t.ratios.groups, name: names.metric });
  }, [fin, chart, per, mode, t, names]);
}
