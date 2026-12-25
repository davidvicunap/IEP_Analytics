"use client";

import { useEffect, useMemo, useRef } from "react";
import { statementOf, type DeskState, type Per, type Years } from "@/lib/desk";
import { fill, useI18n } from "@/lib/i18n";
import { fmtAsOf, fmtBig, fmtDate, fmtNum } from "@/lib/format";
import type { Cell, LineKey, Split, StatementKey } from "@/lib/secFinancials";
import type { CheckIssue } from "@/lib/statements";
import { STATEMENT_ROWS, cagr, commonBase, fmtPct, fmtPerShare, fmtScaled, notReportedSince, pickScale, shownValue, type Mode, type Row } from "@/lib/financialsView";
import { backOf, marginOf, pickFigure, shownColumns, statementColumns, type Columns, type DisplayColumn } from "@/lib/statementColumns";
import type { DeskActions } from "./desk/useDeskState";
import { useFinancials } from "./financialsHooks";
import { ChevronDownIcon } from "./icons";
import { IssueNote, Segmented, Skeleton, buttonClass } from "./ui";
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "./ui/dropdown-menu";
import { DataTable, RowHeader, Td, Th, Tr } from "./ui/table";

type Lang = "es" | "en";
const YEARS: Years[] = ["5", "10", "all"];
const MODES: Mode[] = ["values", "common", "growth"];

/**
 * One SEC statement as a printed annual report reads: one unit for the table, subtotals in
 * bold, negatives in parentheses, the latest year on the right next to its 5-year growth and
 * trend. Three readings: values, share of revenue (or assets), change on the year before. Any
 * figure opens beside the table with the filing it came from. How it reads and what's picked
 * live in the address, so the next company opens the same way.
 */
export default function FinancialStatements({ symbol, statement, title, state: desk, go }: { symbol: string; statement: StatementKey; title: React.ReactNode; state: DeskState; go: DeskActions }) {
  const { t, lang } = useI18n();
  const { per, years, mode } = desk;
  const { state, retry } = useFinancials(symbol);
  const columns = useMemo(() => (state.status === "ok" ? statementColumns(state.data, per) : null), [state, per]);
  const base = commonBase(statement) as "revenue" | "totalAssets";

  return (
    <div>
      <div className="flex min-h-11 items-center justify-between gap-x-3 sm:min-h-9">
        {title}
        <Controls per={per} years={years} mode={mode} base={base} go={go} />
      </div>
      {state.status === "loading" ? (
        <div className="mt-3" aria-busy="true">
          <p role="status" className="sr-only">
            {t.fin.loading}
          </p>
          {/* The table's own rhythm: a header, then a line per row. */}
          <Skeleton className="h-6 w-full" />
          {STATEMENT_ROWS[statement].map((r) => (
            <div key={r.key} className="flex h-9 items-center justify-between border-t border-border">
              <Skeleton className="h-3.5 w-36" />
              <Skeleton className="h-3.5 w-1/2" />
            </div>
          ))}
        </div>
      ) : state.status === "error" ? (
        <IssueNote className="mt-4" issue={state.issue} onRetry={retry} />
      ) : (
        <>
          <StatementTable
            key={`${per}-${statement}`}
            statement={statement}
            all={columns!}
            columns={shownColumns(columns!, per, years)}
            mode={mode}
            annual={per === "annual"}
            splits={state.data.shares.splits}
            lang={lang}
            picked={desk.line && !desk.doc && statementOf(desk.line) === statement ? { line: desk.line, back: desk.back } : null}
            onPick={go.figure}
          />
          <div className="mt-4 max-w-[80ch] space-y-1 text-2xs leading-relaxed text-muted-foreground">
            <p>{mode === "common" ? t.fin.commonLine[base] : mode === "growth" ? t.fin.growthLine[per] : t.fin.pickNote}</p>
            <p>{t.fin.derivedNote}</p>
            {columns!.ttm && <p>{t.fin.ttmNote}</p>}
            {statement === "income" && mode === "values" && <p>{fill(t.fin.verifyNote, { list: [t.fin.checks.gross, t.fin.checks.balance].join("; ") })}</p>}
            {statement === "cashflow" && mode !== "growth" && <p>{t.fin.outflowNote}</p>}
            {columns!.actual.some((c) => Object.values(c.cells).some((x) => x?.alt)) && <p>{t.fin.altNote}</p>}
            <p>
              {t.fin.source} · {t.data.updated} <time dateTime={state.fetchedAt}>{fmtAsOf(state.fetchedAt, lang)}</time>
            </p>
          </div>
        </>
      )}
    </div>
  );
}

/** Annual or quarterly, how many years, and how to read them: three groups in a row, or one menu where they don't fit. */
function Controls({ per, years, mode, base, go }: { per: Per; years: Years; mode: Mode; base: "revenue" | "totalAssets"; go: DeskActions }) {
  const { t } = useI18n();
  const pers = [
    { value: "annual" as Per, label: t.fin.annual },
    { value: "quarterly" as Per, label: t.fin.quarterly },
  ];
  const ranges = YEARS.map((r) => ({ value: r, label: t.fin.ranges[r] }));
  const modes = MODES.map((m) => ({ value: m, label: m === "common" ? t.fin.modes.common[base] : t.fin.modes[m] }));
  const menu = <T extends string>(label: string, value: T, options: { value: T; label: string }[], set: (v: T) => void) => (
    <DropdownMenuRadioGroup value={value} onValueChange={(v) => set(v as T)} aria-label={label} className="border-t border-border pt-1.5 not-first:mt-1.5 first:border-0 first:pt-0">
      <DropdownMenuLabel className="px-2">{label}</DropdownMenuLabel>
      {options.map((o) => (
        <DropdownMenuRadioItem key={o.value} value={o.value} className="min-h-11 px-2 text-ui sm:min-h-8">
          {o.label}
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  );
  return (
    <>
      <div className="hidden shrink-0 items-center gap-2 @min-[52rem]:flex" data-testid="statement-controls">
        <Segmented label={t.fin.periodLabel} value={per} onChange={(v) => go.read({ per: v })} options={pers} />
        <Segmented label={t.fin.rangeLabel} value={years} onChange={(v) => go.read({ years: v })} options={ranges} />
        <Segmented label={t.fin.modeLabel} value={mode} onChange={(v) => go.read({ mode: v })} options={modes} />
      </div>
      <div className="shrink-0 @min-[52rem]:hidden">
        <DropdownMenu>
          <DropdownMenuTrigger className={buttonClass("secondary", true)} data-testid="statement-menu">
            {[pers.find((x) => x.value === per)!.label, mode === "values" ? ranges.find((x) => x.value === years)!.label : modes.find((x) => x.value === mode)!.label].join(", ")}
            <ChevronDownIcon size={14} className="text-muted-foreground" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52 p-1.5">
            {menu(t.fin.periodLabel, per, pers, (v) => go.read({ per: v }))}
            {menu(t.fin.rangeLabel, years, ranges, (v) => go.read({ years: v }))}
            {menu(t.fin.modeLabel, mode, modes, (v) => go.read({ mode: v }))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </>
  );
}

function StatementTable({
  statement,
  all,
  columns,
  mode,
  annual,
  splits,
  lang,
  picked,
  onPick,
}: {
  statement: StatementKey;
  all: Columns;
  columns: DisplayColumn[];
  mode: Mode;
  annual: boolean;
  splits: Split[];
  lang: Lang;
  picked: { line: LineKey; back: number | "ttm" } | null;
  onPick: (line: LineKey, back: number | "ttm") => void;
}) {
  const { actual } = all;
  const summary = mode === "values";
  const { t } = useI18n();
  const scroller = useRef<HTMLDivElement>(null);
  const rows = STATEMENT_ROWS[statement].filter(
    (r) => !(mode === "common" && r.kind) && columns.some((c) => c.cells[r.key] && c.cells[r.key]!.value !== null),
  );

  // Newest period is on the right: start scrolled to it. Where the growth and trend columns after
  // it would push the figures out of view (phones), the newest figures come first and those wait.
  useEffect(() => {
    const el = scroller.current;
    const last = el?.querySelector<HTMLElement>("[data-newest]");
    if (!el || !last) return;
    const end = el.scrollWidth - el.clientWidth;
    const after = el.scrollWidth - (last.offsetLeft + last.offsetWidth);
    el.scrollLeft = after > el.clientWidth / 3 ? last.offsetLeft + last.offsetWidth - el.clientWidth : end;
  }, [columns.length, mode]);

  if (rows.length === 0 || columns.length === 0) return <p className="mt-4 text-sm text-muted-foreground">{t.fin.empty}</p>;

  // One unit for the money figures of the table; share counts get their own.
  const maxOf = (pick: (r: Row) => boolean) =>
    Math.max(0, ...columns.flatMap((c) => rows.filter(pick).map((r) => Math.abs(c.cells[r.key]?.value ?? 0))));
  const scale = pickScale(maxOf((r) => !r.kind));
  const sharesScale = pickScale(maxOf((r) => r.kind === "shares"));
  const fmtValue = (r: Row, v: number | null) =>
    mode !== "values" ? fmtPct(v, lang) : r.kind === "perShare" ? fmtPerShare(v, lang) : fmtScaled(v, r.kind === "shares" ? sharesScale : scale, lang);

  const shownActual = columns.filter((c) => c.kind === "actual");
  const lastIdx = actual.length - 1;
  const fiveYear = (key: LineKey) => (annual && lastIdx >= 5 ? cagr(actual[lastIdx - 5].cells[key]?.value, actual[lastIdx].cells[key]?.value, 5) : null);
  const firstShown = shownActual[0]?.period.end ?? "";
  const splitsShown = statement === "income" && mode !== "common" ? splits.filter((s) => s.before > firstShown) : [];
  const splitText = splitsShown
    .map((s) => {
      const [a, b] = s.ratio >= 1 ? [Math.round(s.ratio), 1] : [1, Math.round(1 / s.ratio)];
      return fill(s.ratio >= 1 ? t.fin.splitItem : t.fin.reverseSplitItem, { a: String(a), b: String(b), y: s.before.slice(0, 4) });
    })
    .join(t.fin.and);

  // The figure in the panel, as the panel resolves it (a company may not have the period asked for).
  const on = picked ? pickFigure(all, picked.line, picked.back, statement) : null;
  // One stop for Tab per row: the newest period's figure. The rest are a click away, and in the panel's list.
  const newest = shownActual.at(-1);
  const tone = (k: DisplayColumn["kind"]) => (k === "ttm" ? "bg-muted" : "");
  const caption = `${t.fin.statements[statement]} · ${annual ? t.fin.annual : t.fin.quarterly}`;

  return (
    <div className="mt-1">
      {/* Phones: 44 px rows, because every figure is a target. */}
      <DataTable label={caption} fit scrollRef={scroller} bleed="page" className="max-sm:[&>table]:[--dt-y:0.8rem]">
        <thead>
          <tr>
            <Th pin>
              <span className="sr-only">{t.fin.lineItem}</span>
              {mode === "values" && <span>{fill(t.fin.unitHead, { unit: t.fin.units[scale.unit] })}</span>}
            </Th>
            {columns.map((c, i) => (
              <Th key={`${c.kind}-${c.period.label}-${c.period.end}`} data-newest={i === columns.length - 1 || undefined} num title={c.kind === "ttm" ? fill(t.fin.ttmSub, { d: fmtDate(c.period.end, lang) }) : fmtDate(c.period.end, lang)} className={`pl-4 font-medium text-foreground ${tone(c.kind)}`}>
                {c.period.label}
              </Th>
            ))}
            {summary && annual && (
              <Th num className="pl-6 font-medium" title={t.fin.cagrTitle}>
                {t.fin.cagrHead}
              </Th>
            )}
            {summary && <Th className="pl-4 font-medium">{t.fin.trendHead}</Th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const since = notReportedSince(actual.map((c) => c.cells[r.key] ?? { value: null }), actual.map((c) => c.period));
            const weight = r.total ? "font-semibold" : "";
            const unit = mode === "values" && r.kind ? (r.kind === "perShare" ? t.fin.perShareUnit : fill(t.fin.sharesUnit, { unit: t.fin.units[sharesScale.unit] })) : null;
            const g = summary ? fiveYear(r.key) : null;
            return (
              <Tr key={r.key} rule={r.total ? "strong" : undefined}>
                <RowHeader pin className={`pr-3 ${r.total ? "font-semibold" : ""}`}>
                  <span className="block w-36 whitespace-normal leading-snug sm:w-52">
                    {t.fin.lines[r.key]}
                    {unit && <span className="block text-2xs font-normal text-muted-foreground">{unit}</span>}
                    {since && (
                      <span className="block text-2xs font-normal text-muted-foreground" title={t.fin.notReportedTitle}>
                        {fill(t.fin.notReported, { p: since })}
                      </span>
                    )}
                  </span>
                </RowHeader>
                {columns.map((col, i) => {
                  const c = col.cells[r.key];
                  const v = shownValue(r, col.cells, col.prev, mode, statement);
                  const text = (
                    <>
                      {fmtValue(r, v)}
                      {mode === "values" && c?.derived && c.derived !== "projection" && <span className="text-muted-foreground" aria-label={t.fin.derivedMark}>*</span>}
                      {mode === "values" && c?.alt && (
                        <span className="text-warn" aria-label={fill(t.fin.altTitle, { v: fmtValue(r, c.alt.value), concept: c.alt.concept })}>†</span>
                      )}
                    </>
                  );
                  if (!c || c.value === null)
                    return (
                      <Td key={i} num className={`pl-4 ${weight} ${tone(col.kind)}`}>
                        {text}
                      </Td>
                    );
                  const chosen = on?.line === r.key && on.column === col;
                  return (
                    <Td key={i} num className={`relative pl-4 ${weight} ${tone(col.kind)}`} title={mode === "values" ? cellTitle(c, (x) => fmtValue(r, x), t.fin.altTitle, t.fin.splitTitle) : undefined}>
                      {/* The button is the figure and the cell around it: the whole cell is the target. */}
                      <button
                        type="button"
                        tabIndex={col === newest ? 0 : -1}
                        aria-pressed={chosen}
                        aria-label={`${t.fin.lines[r.key]}, ${col.period.label}: ${fmtValue(r, v)}`}
                        onClick={() => onPick(r.key, backOf(all, col))}
                        className={`cursor-pointer tabular-nums after:absolute after:inset-0 after:rounded-[3px] hover:after:bg-info/10 ${chosen ? "font-semibold after:ring-1 after:ring-info after:ring-inset after:bg-info/10" : ""}`}
                      >
                        {text}
                      </button>
                    </Td>
                  );
                })}
                {summary && annual && (
                  <Td num className={`pl-6 ${weight}`}>
                    {g === null ? <span className="text-muted-foreground">—</span> : fmtPct(g, lang)}
                  </Td>
                )}
                {summary && (
                  <Td className="pl-4 align-middle">
                    <Spark values={shownActual.map((c) => c.cells[r.key]?.value ?? null)} />
                  </Td>
                )}
              </Tr>
            );
          })}
          {statement === "income" &&
            mode === "values" &&
            (["gross", "operating", "net"] as const).map((m, k) => (
              <Tr key={m} rule={k === 0 ? "strong" : undefined}>
                <RowHeader pin className="pr-3 font-normal text-muted-foreground">
                  {t.fin.margins[m]}*
                </RowHeader>
                {columns.map((col, i) => (
                  <Td key={i} num className={`pl-4 text-muted-foreground ${tone(col.kind)}`}>
                    {fmtPct(marginOf(col.cells, m), lang)}
                  </Td>
                ))}
                {summary && annual && <Td />}
                {summary && <Td />}
              </Tr>
            ))}
          {statement === "income" && mode === "values" && (
            <Tr>
              <RowHeader pin className="pr-3 font-normal text-muted-foreground">
                {t.fin.verify}
              </RowHeader>
              {columns.map((col, i) => (
                <Td key={i} num className={`pl-4 ${tone(col.kind)}`}>
                  <CheckMark checks={col.checks} lang={lang} />
                </Td>
              ))}
              {summary && annual && <Td />}
              {summary && <Td />}
            </Tr>
          )}
        </tbody>
      </DataTable>
      {splitText && <p className="mt-3 text-xs text-muted-foreground">{fill(t.fin.splitNote, { list: splitText })}</p>}
    </div>
  );
}

/** A row's shape over the years shown: decorative (the figures are in the row itself). */
function Spark({ values }: { values: (number | null)[] }) {
  const nums = values.filter((v): v is number => v !== null);
  if (nums.length < 2) return <span className="text-muted-foreground">—</span>;
  const max = Math.max(0, ...nums);
  const min = Math.min(0, ...nums);
  const span = max - min || 1;
  const W = 76;
  const H = 20;
  const gap = 2;
  const bw = Math.max(1.5, (W - gap * (values.length - 1)) / values.length);
  const zero = (max / span) * H;
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true" className="block">
      {values.map((v, i) =>
        v === null ? null : (
          <rect
            key={i}
            x={i * (bw + gap)}
            y={v >= 0 ? zero - (v / span) * H : zero}
            width={bw}
            height={Math.max(1, (Math.abs(v) / span) * H)}
            rx={1}
            fill={v < 0 ? "var(--chart-negative)" : "var(--chart-1)"}
            opacity={i === values.length - 1 ? 1 : 0.45}
          />
        ),
      )}
    </svg>
  );
}

function CheckMark({ checks, lang }: { checks: DisplayColumn["checks"]; lang: Lang }) {
  const { t } = useI18n();
  if (!checks || checks.checked === 0) return <span className="text-muted-foreground" title={t.fin.verifyNone}>—</span>;
  const money = (v: number) => `${v < 0 ? "−" : ""}$${fmtBig(Math.abs(v), lang)}`;
  const describe = (i: CheckIssue) =>
    i.kind === "gross"
      ? fill(t.fin.issues.gross, { r: money(i.reported), e: money(i.expected) })
      : i.kind === "balance"
        ? fill(t.fin.issues.balance, { a: money(i.assets), l: money(i.liabilitiesPlusEquity) })
        : fill(t.fin.issues.source, {
            line: i.line === "revenue" ? t.fin.lines.revenue : t.fin.lines.netIncome,
            s: money(i.sec),
            o: money(i.other),
            d: `${fmtNum(((i.sec - i.other) / Math.abs(i.other)) * 100, lang, 1)}%`,
          });
  const text = checks.ok
    ? fill(t.fin.verifyOk, { list: String(checks.checked) })
    : fill(t.fin.verifyIssues, { list: checks.issues.map(describe).join("; ") });
  return checks.ok ? (
    <span className="text-up" title={text} aria-label={text}>✓</span>
  ) : (
    <span className="text-warn cursor-help" title={text} aria-label={text}>⚠</span>
  );
}

function cellTitle(c: Cell, fmt: (v: number | null) => string, altTitle: string, splitTitle: string): string | undefined {
  const parts: string[] = [];
  if (c.concept) parts.push(`us-gaap:${c.concept}${c.accn ? ` · ${c.accn}` : ""}`);
  else if (c.derived) parts.push("IEP");
  if (c.splitAdjusted) parts.push(fill(splitTitle, { k: String(+c.splitAdjusted.toFixed(4)) }));
  if (c.alt) parts.push(fill(altTitle, { v: fmt(c.alt.value), concept: `us-gaap:${c.alt.concept}` }));
  return parts.length ? parts.join("\n") : undefined;
}
