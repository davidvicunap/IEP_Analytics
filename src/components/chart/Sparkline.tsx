import { sparkPath, type SparkPoint } from "@/lib/sparklines";

/**
 * A price line with no axes: the closes in a small box, in the one-measure colour. It's a picture
 * of the figures `label` reads out (first and last close and the change), which a screen reader
 * hears and a mouse sees as a tooltip.
 */
export function Sparkline({ points, label, width = 64, height = 20, className }: { points: SparkPoint[]; label: string; width?: number; height?: number; className?: string }) {
  const d = sparkPath(points, width, height);
  if (!d) return null;
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label} className={className}>
      <title>{label}</title>
      <path d={d} fill="none" stroke="var(--chart-1)" strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}
