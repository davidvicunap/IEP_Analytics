"use client";

import type { LineId } from "@/lib/metricSeries";
import { fill, useI18n } from "@/lib/i18n";
import { ChartIcon } from "../icons";

/** A line's name in a table: a press charts it above, another press closes the chart. */
export default function LineName({ id, name, charted, onChart }: { id: LineId; name: string; charted: LineId | null; onChart: (line: LineId | null) => void }) {
  const { t } = useI18n();
  const on = charted === id;
  return (
    <button
      type="button"
      aria-pressed={on}
      title={on ? t.metrics.chart.close : fill(t.metrics.chart.open, { l: name })}
      onClick={() => onChart(on ? null : id)}
      data-chart={id}
      // The name's whole cell is the target (`after` fills the pinned cell), as a figure's is.
      className="group/name inline-flex max-w-full cursor-pointer items-baseline gap-1.5 text-left leading-snug decoration-border-strong underline-offset-4 after:absolute after:inset-0 hover:underline"
    >
      <span className="min-w-0">{name}</span>
      <ChartIcon size={13} className={`relative top-0.5 text-muted-foreground transition-opacity ${on ? "text-info" : "opacity-60 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover/name:opacity-100 [@media(hover:hover)]:group-focus-visible/name:opacity-100"}`} />
    </button>
  );
}
