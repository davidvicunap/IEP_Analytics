"use client";

// Tables of figures: one look and one behaviour for every table (styles: `.data-table` in
// globals.css). The region scrolls sideways when the table is wider than the screen, takes
// keyboard focus and is named by `label` (also the table's caption). Cells mark what they hold:
// `num` right-aligns a figure, `pin` keeps the first column in view.
import { useContext } from "react";
import { cn } from "@/lib/utils";
import { InWindow } from "./index";

type Bleed = "panel" | "page" | "none";

/**
 * - `label`: names the region and the table. Make it say more than the section's own title
 *   ("Latest quarter: Q3 · ended …", "Calls by endpoint"): two landmarks with one name are
 *   hard to tell apart for a screen reader (axe: landmark-unique).
 * - `bleed`: "panel" inside a boxed Panel (the table runs 16 px into its padding), "page" on the
 *   page (edge to edge on phones, flush from 640 px), "none" flush everywhere.
 * - `density`: "regular" rows (8 px above and below) or "compact" (5 px), for long lists.
 * - `minWidth`: below it the table scrolls sideways instead of squeezing its columns.
 * - `maxHeight`: the rows scroll inside the region and the header stays in view.
 */
export function DataTable({
  label,
  bleed = "panel",
  density = "regular",
  minWidth,
  maxHeight,
  fit = false,
  scrollRef,
  className,
  children,
}: {
  /** The scrolling region, e.g. to start a long table at its latest columns. */
  scrollRef?: React.Ref<HTMLDivElement>;
  label: string;
  bleed?: Bleed;
  density?: "regular" | "compact";
  minWidth?: string;
  maxHeight?: string;
  /** As wide as its content (wide statements), not the full width. */
  fit?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  // Pinned cells and a sticky header take the surface they sit on: a Panel or a canvas window
  // (card), otherwise the page.
  const inWindow = useContext(InWindow);
  const surface = bleed === "panel" || inWindow ? "var(--card)" : "var(--background)";
  return (
    <div
      ref={scrollRef}
      role="region"
      aria-label={label}
      tabIndex={0}
      data-max={maxHeight ? "" : undefined}
      className={cn("data-table-scroll relative overflow-x-auto", bleed === "panel" && "-mx-4", bleed === "page" && "-mx-4 sm:mx-0", maxHeight && "overflow-y-auto", className)}
      style={{ ["--dt-surface" as string]: surface, maxHeight }}
    >
      <table className={cn("data-table", fit && "w-max min-w-full")} data-density={density} data-bleed={bleed} style={minWidth ? { minWidth } : undefined}>
        <caption className="sr-only">{label}</caption>
        {children}
      </table>
    </div>
  );
}

type CellFlags = { num?: boolean; pin?: boolean };
const flags = ({ num, pin }: CellFlags) => ({ "data-num": num ? "" : undefined, "data-pin": pin ? "" : undefined });

/** A column header. */
export function Th({ num, pin, scope = "col", ...p }: React.ThHTMLAttributes<HTMLTableCellElement> & CellFlags) {
  return <th scope={scope} {...flags({ num, pin })} {...p} />;
}

/** A row's own header: what the row is about. */
export function RowHeader({ num, pin, ...p }: React.ThHTMLAttributes<HTMLTableCellElement> & CellFlags) {
  return <th scope="row" {...flags({ num, pin })} {...p} />;
}

export function Td({ num, pin, ...p }: React.TdHTMLAttributes<HTMLTableCellElement> & CellFlags) {
  return <td {...flags({ num, pin })} {...p} />;
}

/**
 * - `rule="strong"`: a firmer line above the row (totals, a new group).
 * - `mark`: the row the others are compared with.
 * - `hover`: rows that are links light up under the pointer.
 */
export function Tr({ rule, mark, hover, ...p }: React.HTMLAttributes<HTMLTableRowElement> & { rule?: "strong"; mark?: boolean; hover?: boolean }) {
  return <tr data-rule={rule} data-mark={mark ? "" : undefined} data-hover={hover ? "" : undefined} {...p} />;
}

/** A column header that sorts the table: the arrow shows the direction, `aria-sort` says it. */
export function SortTh({
  label,
  sortLabel,
  active,
  dir,
  onSort,
  num,
  pin,
  className,
}: {
  label: string;
  /** The button's name, e.g. "Sort by Revenue". */
  sortLabel: string;
  active: boolean;
  dir: "asc" | "desc";
  onSort: () => void;
} & CellFlags & { className?: string }) {
  return (
    // The button runs down to the header rule and its label sits 8 px above it, on the same
    // line as a plain header in the same row (`pb-0` here, `pb-2` on the button).
    <Th num={num} pin={pin} aria-sort={active ? (dir === "asc" ? "ascending" : "descending") : "none"} className={cn("pb-0", className)}>
      <button
        type="button"
        onClick={onSort}
        aria-label={sortLabel}
        // At least 44 × 44 on phones, also for a short label ("D/P"); a figure's header stays
        // flush right over its column.
        className={cn(
          "inline-flex min-h-11 min-w-11 items-end gap-1 pb-2 align-bottom whitespace-nowrap hover:text-fg sm:min-h-8 sm:min-w-0",
          num && "justify-end",
          active && "font-medium text-fg",
        )}
      >
        {label}
        {active && <span aria-hidden="true">{dir === "asc" ? "↑" : "↓"}</span>}
      </button>
    </Th>
  );
}
