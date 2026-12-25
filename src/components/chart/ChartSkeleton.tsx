import { Skeleton } from "../ui";

/** The price chart's drawing area. */
export const CHART_HEIGHT = "h-[min(60vh,540px)] min-h-[340px]";

/**
 * The price chart's place while its code or its prices are on their way: the same height as the
 * finished block (controls, the day's line, the drawing, legend and source), so what follows
 * doesn't move when it arrives.
 */
export default function ChartSkeleton({ toolbar }: { /** The real controls, once their code is here. */ toolbar?: React.ReactNode }) {
  return (
    <>
      {toolbar ?? (
        <div className="flex h-[9.75rem] flex-col gap-2 sm:h-9">
          <Skeleton className="h-12 w-60 sm:h-9" />
          <Skeleton className="h-12 w-64 sm:hidden" />
        </div>
      )}
      <Skeleton className={`mt-9 w-full ${CHART_HEIGHT}`} />
      <div className="h-[10.625rem] sm:h-[8.6875rem]" />
    </>
  );
}
