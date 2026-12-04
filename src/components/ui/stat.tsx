"use client";

// One figure with its name, and optionally what it changed by, when it's from and where it came
// from: the same look wherever a single number is the point (Highlights, notebooks, the plan,
// /stats). A group of stats is a description list (`StatList`), so a screen reader hears each
// name with its value.
import { useI18n } from "@/lib/i18n";
import { fmtAsOf } from "@/lib/format";
import { cn } from "@/lib/utils";

export function StatList({ className, children, ...p }: React.HTMLAttributes<HTMLDListElement>) {
  return (
    <dl className={cn("num grid", className)} {...p}>
      {children}
    </dl>
  );
}

const VALUE = {
  // A headline figure: Highlights, /stats.
  md: "mt-1 text-2xl font-semibold leading-none tracking-[-0.02em]",
  // A figure among several: a plan's levels.
  sm: "mt-0.5 text-sm font-medium",
} as const;

/**
 * - `value`: the figure, already formatted; `null` shows a dash.
 * - `meta`: what the figure is (its period, its unit), in small muted type under it.
 * - `change`: what it moved by, as text with its sign. `tone` colours it only for gains and
 *   losses; the sign says it too.
 * - `source`: where it came from and when, for a stat shown on its own. A group under one
 *   SourceNote leaves it out.
 * - `children`: a small chart or note under the figure.
 */
export function Stat({
  label,
  value,
  size = "md",
  meta,
  change,
  tone,
  source,
  className,
  children,
}: {
  label: React.ReactNode;
  value: React.ReactNode | null;
  size?: keyof typeof VALUE;
  meta?: React.ReactNode;
  change?: React.ReactNode;
  tone?: "up" | "down";
  source?: { name: React.ReactNode; at?: string };
  className?: string;
  children?: React.ReactNode;
}) {
  const { lang } = useI18n();
  return (
    <div className={cn("min-w-0", className)}>
      <dt className={size === "md" ? "text-ui font-medium text-muted-foreground" : "text-xs text-muted-foreground"}>{label}</dt>
      <dd className={cn(VALUE[size], "break-words")}>{value ?? "—"}</dd>
      {(meta || change) && (
        <dd className="mt-1.5 text-xs text-muted-foreground">
          {meta}
          {meta && change && " · "}
          {change && <span className={tone === "up" ? "text-up" : tone === "down" ? "text-down" : undefined}>{change}</span>}
        </dd>
      )}
      {source && (
        <dd className="mt-1 text-2xs text-muted-foreground">
          {source.name}
          {source.at && (
            <>
              {" · "}
              <time dateTime={source.at}>{fmtAsOf(source.at, lang)}</time>
            </>
          )}
        </dd>
      )}
      {children && <dd>{children}</dd>}
    </div>
  );
}
