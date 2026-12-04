"use client";

// The frame around every chart we draw: its title, a legend that names each mark (identity is
// never colour alone), where the figures came from and when, and the same figures as a table.
// Colours come from the chart tokens (lib/chartTheme.ts); legend text stays in muted ink.
import { useId } from "react";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { SourceNote } from "./index";

export type LegendItem = {
  label: React.ReactNode;
  /** A solid line, a dashed one (a band's edges) or a filled bar. */
  mark: "line" | "dash" | "bar";
  /** A CSS colour, normally a chart token: `var(--chart-1)`, `var(--chart-reference)`. */
  color: string;
};

export function Legend({ items, className }: { items: LegendItem[]; className?: string }) {
  return (
    <ul className={cn("flex flex-wrap gap-x-4 gap-y-1 text-2xs text-muted-foreground", className)}>
      {items.map((it, i) => (
        <li key={i} className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className={it.mark === "bar" ? "h-2.5 w-2.5 rounded-sm" : it.mark === "dash" ? "w-4 border-t-2 border-dashed" : "h-0.5 w-4 rounded"}
            style={it.mark === "dash" ? { borderColor: it.color } : { background: it.color }}
          />
          {it.label}
        </li>
      ))}
    </ul>
  );
}

/**
 * - `title`: the chart's name, as a heading of `level` (default 3); leave it out when the
 *   section around the chart already names it.
 * - `legend`: required for two or more marks.
 * - `source`: where the figures came from and when; leave it out only when one note for the
 *   whole section sits right under it.
 * - `table`: the figures as a table, behind a disclosure (`tableLabel` names it).
 */
export function ChartFrame({
  title,
  level = 3,
  description,
  legend,
  source,
  table,
  tableLabel,
  className,
  children,
}: {
  title?: React.ReactNode;
  level?: 2 | 3 | 4;
  description?: React.ReactNode;
  legend?: LegendItem[];
  source?: { name: React.ReactNode; at?: string };
  table?: React.ReactNode;
  tableLabel?: string;
  className?: string;
  children: React.ReactNode;
}) {
  const { t } = useI18n();
  const id = useId();
  const H = `h${level}` as const;
  return (
    <section aria-labelledby={title ? id : undefined} className={cn("min-w-0", className)}>
      {title && (
        <H id={id} className="text-sm font-semibold">
          {title}
        </H>
      )}
      {description && <p className="mt-1 max-w-[68ch] text-xs leading-relaxed text-muted-foreground">{description}</p>}
      <div className={title || description ? "mt-3" : undefined}>{children}</div>
      {legend && legend.length > 0 && <Legend items={legend} className="mt-2" />}
      {table && (
        <details className="mt-2 text-xs">
          <summary className="link inline-flex min-h-11 cursor-pointer select-none items-center sm:min-h-8">{tableLabel ?? t.ux.showTable}</summary>
          <div className="mt-1">{table}</div>
        </details>
      )}
      {source && <SourceNote className="mt-2" source={source.name} asOf={source.at} />}
    </section>
  );
}
