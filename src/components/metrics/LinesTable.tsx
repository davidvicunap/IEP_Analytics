"use client";

// A table of lines over time: ratios, segments, figures from the reports' text. A line's name
// charts it above; a figure opens beside the table with the filing it came from. The newest period
// is on the right, and the table starts scrolled to it.
import { useEffect, useRef } from "react";
import type { LineId } from "@/lib/metricSeries";
import { DataTable, RowHeader, Td, Th, Tr } from "../ui/table";
import LineName from "./LineName";

export interface LineCell {
  text: string;
  /** Null prints a dash and opens nothing. */
  value: number | null;
  back: number | "ttm";
  /** Worked out by us rather than printed in the filing. */
  derived?: boolean;
  /** The line is measured another way from this period on. */
  breakHere?: boolean;
}
export interface LineRow {
  key: string;
  /** Null for a row that isn't a line of its own (what the others leave out). */
  id: LineId | null;
  name: string;
  sub?: React.ReactNode;
  strong?: boolean;
  muted?: boolean;
  rule?: boolean;
  cells: LineCell[];
  /** Cells after the periods. */
  after?: React.ReactNode;
}

export default function LinesTable({
  caption,
  corner,
  periods,
  after,
  afterCount = 0,
  groups,
  picked,
  onPick,
  charted,
  onChart,
  derivedMark,
}: {
  caption: string;
  corner?: React.ReactNode;
  periods: { key: string; label: string; title?: string; tint?: boolean }[];
  after?: React.ReactNode;
  afterCount?: number;
  groups: { key: string; label?: string; rows: LineRow[]; foot?: React.ReactNode }[];
  picked: { line: LineId; back: number | "ttm" } | null;
  onPick: (line: LineId, back: number | "ttm") => void;
  charted: LineId | null;
  onChart: (line: LineId | null) => void;
  derivedMark?: string;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = scroller.current;
    const last = el?.querySelector<HTMLElement>("[data-newest]");
    if (!el || !last) return;
    const end = el.scrollWidth - el.clientWidth;
    const rest = el.scrollWidth - (last.offsetLeft + last.offsetWidth);
    // Where the columns after the periods would push the figures out of view (phones), the figures come first.
    el.scrollLeft = rest > el.clientWidth / 3 ? last.offsetLeft + last.offsetWidth - el.clientWidth : end;
  }, [periods.length]);
  const newest = (cells: LineCell[]) => cells.findLastIndex((c) => c.value !== null);
  return (
    <DataTable label={caption} fit scrollRef={scroller} bleed="page" className="max-sm:[&>table]:[--dt-y:0.8rem]">
      <thead>
        <tr>
          <Th pin>{corner}</Th>
          {periods.map((p, i) => (
            <Th key={p.key} num title={p.title} data-newest={i === periods.length - 1 || undefined} className={`pl-4 font-medium text-foreground ${p.tint ? "bg-muted" : ""}`}>
              {p.label}
            </Th>
          ))}
          {after}
        </tr>
      </thead>
      {groups.map((g, k) => (
        <tbody key={g.key}>
          {g.label && (
            <Tr rule={k > 0 ? "strong" : undefined}>
              <Th scope="colgroup" colSpan={periods.length + 1 + afterCount} className="pb-1.5 pt-4 font-semibold text-foreground">
                <span className="sticky left-0 inline-block max-sm:left-4">{g.label}</span>
              </Th>
            </Tr>
          )}
          {g.rows.map((r) => (
            <Tr key={r.key} rule={r.rule ? "strong" : undefined} className={r.muted ? "text-muted-foreground" : undefined} data-row={r.id ?? undefined}>
              <RowHeader pin className={`pr-3 ${r.strong ? "font-semibold" : "font-normal"}`}>
                <span className="block w-36 whitespace-normal leading-snug sm:w-56">
                  {r.id ? <LineName id={r.id} name={r.name} charted={charted} onChart={onChart} /> : r.name}
                  {r.sub && <span className="block text-2xs font-normal text-muted-foreground">{r.sub}</span>}
                </span>
              </RowHeader>
              {r.cells.map((c, i) => {
                const cls = `relative pl-4 ${r.strong ? "font-semibold" : ""} ${periods[i].tint ? "bg-muted" : ""} ${c.breakHere ? "border-l border-l-foreground/40 [border-left-style:dashed]" : ""}`;
                if (c.value === null || !r.id)
                  return (
                    <Td key={i} num data-break={c.breakHere || undefined} className={cls}>
                      {c.value === null ? <span className="text-muted-foreground">—</span> : c.text}
                    </Td>
                  );
                const on = picked?.line === r.id && picked.back === c.back;
                return (
                  <Td key={i} num data-break={c.breakHere || undefined} className={cls}>
                    <button
                      type="button"
                      tabIndex={i === newest(r.cells) ? 0 : -1}
                      aria-pressed={on}
                      aria-label={`${r.name}, ${periods[i].label}: ${c.text}`}
                      onClick={() => onPick(r.id!, c.back)}
                      className={`cursor-pointer tabular-nums after:absolute after:inset-0 after:rounded-[3px] hover:after:bg-info/10 ${on ? "font-semibold after:bg-info/10 after:ring-1 after:ring-inset after:ring-info" : ""}`}
                    >
                      {c.text}
                      {c.derived && derivedMark && (
                        <span className="text-muted-foreground" aria-label={derivedMark}>
                          *
                        </span>
                      )}
                    </button>
                  </Td>
                );
              })}
              {r.after}
            </Tr>
          ))}
          {g.foot && (
            <tr>
              <td colSpan={periods.length + 1 + afterCount} className="p-0">
                <span className="sticky left-0 inline-block max-sm:left-4">{g.foot}</span>
              </td>
            </tr>
          )}
        </tbody>
      ))}
    </DataTable>
  );
}
