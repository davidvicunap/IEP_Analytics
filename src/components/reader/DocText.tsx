"use client";

import { memo } from "react";
import { fold, type DocBlock, type DocRow, type OutlineEntry, type Place } from "@/lib/filingDoc";
import { firstData, isNumber } from "@/lib/figurePlace";
import { useI18n } from "@/lib/i18n";
import { riskTitle } from "@/lib/riskChanges";
import { Badge } from "../ui";

/** Text with the searched words marked. */
function Words({ t, find }: { t: string; find: string }) {
  if (!find) return t;
  const low = fold(t);
  const out: React.ReactNode[] = [];
  let from = 0;
  for (let at = low.indexOf(find); at >= 0; at = low.indexOf(find, from)) {
    out.push(t.slice(from, at), <mark key={at} className="rounded-sm bg-warn-bg text-inherit">{t.slice(at, at + find.length)}</mark>);
    from = at + find.length;
  }
  return out.length ? [...out, t.slice(from)] : t;
}

type GridBlock = Extract<DocBlock, { k: "grid" }>;

/** Which columns hold figures: they line up on the right, and so do their headings. */
function numericColumns(block: GridBlock, data: number): boolean[] {
  const n = Array.from({ length: block.w }, () => 0);
  for (let i = data; i < block.r.length; i++) for (const c of block.r[i].c) if (c[1] > 0) n[c[1]] += isNumber(c[0]) ? 1 : -1;
  return n.map((x) => x > 0);
}

/** A table of the filing, in its own columns. `rows`: only some of its rows (an excerpt). `on`: the cells to point at. */
export function Grid({ block, rows, on, find = "", dense = false }: { block: GridBlock; rows?: readonly number[]; on?: readonly { row: number; cell: number | null }[]; find?: string; dense?: boolean }) {
  const { t } = useI18n();
  const data = firstData(block);
  const numeric = numericColumns(block, data);
  const shown = rows ?? block.r.map((_, i) => i);
  const pad = dense ? "px-1.5 py-1" : "px-2 py-1.5";
  return (
    // A group, not a region: a report has a hundred tables, and landmarks are for the page's few parts.
    <div className="overflow-x-auto" tabIndex={0} role="group" aria-label={t.reader.table}>
      <table className="w-full border-collapse text-xs leading-5 tabular-nums">
        <tbody>
          {shown.map((i, n) => {
            const r = block.r[i];
            const picked = on?.filter((o) => o.row === i) ?? [];
            const gap = n > 0 && i > shown[n - 1] + 1 && i >= data && shown[n - 1] >= data;
            return (
              <Row key={i} i={i} r={r} header={i < data} numeric={numeric} width={block.w} find={find} pad={pad} gap={gap} picked={picked.length > 0} cells={picked.map((p) => p.cell)} label={t.reader.figureHere} />
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Row({ i, r, header, numeric, width, find, pad, gap, picked, cells, label }: { i: number; r: DocRow; header: boolean; numeric: boolean[]; width: number; find: string; pad: string; gap: boolean; picked: boolean; cells: (number | null)[]; label: string }) {
  const out: React.ReactNode[] = [];
  let col = 0;
  r.c.forEach((c, k) => {
    const [text, at, span = 1] = c;
    if (at > col) out.push(<td key={`g${k}`} colSpan={at - col} />);
    const here = cells.includes(k);
    const side = at === 0 ? "text-left" : header ? (span > 1 ? "text-center" : numeric[at] ? "text-right" : "text-left") : numeric[at] || isNumber(text) ? "text-right whitespace-nowrap" : "text-left";
    const name = at === 0 && !header && r.c.length > 1;
    const cls = `${pad} ${side} align-bottom ${name ? "font-normal" : ""} ${here ? "rounded bg-info-bg font-semibold ring-1 ring-inset ring-ring" : ""}`;
    // A long line of text alone in its row (a heading inside the table) spans it.
    const full = r.c.length === 1 && at === 0 ? width : span;
    out.push(
      name ? (
        <th key={k} scope="row" colSpan={full > 1 ? full : undefined} className={cls}>
          <Words t={text} find={find} />
        </th>
      ) : (
        <td key={k} colSpan={full > 1 ? full : undefined} className={cls} aria-label={here ? `${text}. ${label}` : undefined} data-here={here || undefined}>
          <Words t={text} find={find} />
        </td>
      ),
    );
    col = at + full;
  });
  return (
    <tr data-r={i} className={`border-b border-border last:border-0 ${gap ? "border-t border-t-border-strong" : ""} ${header ? "text-muted-foreground" : ""} ${r.e ? "font-semibold" : ""} ${picked && !cells.some((c) => c !== null) ? "bg-info-bg" : ""}`}>
      {out}
    </tr>
  );
}

export interface TextProps {
  blocks: readonly DocBlock[];
  from: number;
  to: number;
  outline: readonly OutlineEntry[];
  /** The place opened: a figure's cell, a paragraph. */
  here: Place | null;
  find: string;
  /** Risk titles that are new or reworded this year. */
  marks: ReadonlyMap<string, "new" | "changed"> | null;
  /** Something to show right after a block (the risk changes, after the section's title). */
  after: { block: number; node: React.ReactNode } | null;
  compact: boolean;
}

/** A stretch of the report. Memoised: it is long, and scrolling changes what surrounds it, not itself. */
export const DocText = memo(function DocText({ blocks, from, to, outline, here, find, marks, after, compact }: TextProps) {
  const level = new Map(outline.map((o) => [o.b, o.l]));
  const out: React.ReactNode[] = [];
  for (let i = from; i < to; i++) {
    const b = blocks[i];
    const on = here?.block === i;
    if (b.k === "grid")
      out.push(
        <div key={i} data-b={i} tabIndex={-1} className={`my-4 ${compact ? "-mx-1.5" : "-mx-2"}`}>
          <Grid block={b} find={find} dense={compact} on={on && here.row !== null ? [{ row: here.row, cell: here.cell }] : undefined} />
        </div>,
      );
    else out.push(<Paragraph key={i} i={i} t={b.t} title={!!b.e} lead={b.h ?? 0} level={level.get(i)} on={on} find={find} mark={(marks && marks.get(riskTitle(b) ?? "")) || null} compact={compact} />);
    if (after?.block === i) out.push(<div key="after">{after.node}</div>);
  }
  return <>{out}</>;
});

function Paragraph({ i, t, title, lead, level, on, find, mark, compact }: { i: number; t: string; title: boolean; lead: number; level: 0 | 1 | 2 | undefined; on: boolean; find: string; mark: "new" | "changed" | null; compact: boolean }) {
  const { t: dict } = useI18n();
  const text = lead ? (
    <>
      <strong className="font-semibold">
        <Words t={t.slice(0, lead)} find={find} />
      </strong>
      <Words t={t.slice(lead)} find={find} />
    </>
  ) : (
    <Words t={t} find={find} />
  );
  const flag = mark && (
    <span className="mr-2 align-middle">
      <Badge tone={mark === "new" ? "info" : "warn"}>{dict.reader.marks[mark]}</Badge>
    </span>
  );
  const here = on ? "-mx-2 rounded bg-info-bg px-2 py-1" : "";
  // A section can start at a plain paragraph (a bank's discussion has no title of its own): it only gets the line above.
  if (level !== undefined && level < 2 && t.length > 160)
    return (
      <p data-b={i} tabIndex={-1} className={`mb-3 mt-9 border-t border-border-strong pt-5 outline-none first:mt-0 first:border-t-0 first:pt-1 ${here}`}>
        {text}
      </p>
    );
  // On its own page the report's title is the h1; in the panel, an h2.
  const [Section, Part] = compact ? (["h3", "h4"] as const) : (["h2", "h3"] as const);
  if (level !== undefined && level < 2)
    return (
      <Section data-b={i} tabIndex={-1} className={`mb-3 mt-9 border-t border-border-strong pt-5 font-semibold tracking-[-0.01em] outline-none first:mt-0 first:border-t-0 first:pt-1 ${compact ? "text-base leading-6" : "text-xl leading-7"} ${here}`}>
        {text}
      </Section>
    );
  if (level === 2 || title)
    return (
      <Part data-b={i} tabIndex={-1} className={`mb-2 font-semibold outline-none ${level === 2 ? "mt-7" : "mt-5"} ${level === 2 && !compact ? "text-lg" : ""} ${here}`}>
        {flag}
        {text}
      </Part>
    );
  return (
    <p data-b={i} tabIndex={-1} className={`mb-3 outline-none ${/^[•·▪■–-]\s/.test(t) ? "pl-4 -indent-3" : ""} ${here}`}>
      {flag}
      {text}
    </p>
  );
}
