"use client";

import { useMemo } from "react";
import { fill, useI18n } from "@/lib/i18n";
import type { Per } from "@/lib/desk";
import { filingUrl, type Cell, type LineKey, type StatementKey } from "@/lib/secFinancials";
import { filingDocUrl } from "@/lib/filingsShared";
import type { Asked } from "@/lib/figurePlace";
import { STATEMENT_ROWS, fmtPct, fmtPerShare, fmtScaled, pickScale } from "@/lib/financialsView";
import { fmtAsOf, fmtBig, fmtDate } from "@/lib/format";
import { backOf, lineHistory, pickFigure, statementColumns, type Figure } from "@/lib/statementColumns";
import { useFilings } from "../filingsHooks";
import { useFinancials } from "../financialsHooks";
import { ExternalIcon } from "../icons";
import { IssueNote, Skeleton } from "../ui";
import InFiling from "./InFiling";
import type { DeskActions } from "./useDeskState";

/** "+31.6%" / "−4.0%": a change always carries its sign (statements keep parentheses for negatives). */
const signed = (v: number, lang: "es" | "en") => `${v > 0 ? "+" : v < 0 ? "−" : ""}${fmtPct(Math.abs(v), lang)}`;

/** One figure: what it is, how it compares, the filing it came from, and the same line in every other period. */
export default function FigureCard({ symbol, line, back, per, statement, go }: { symbol: string; line: LineKey; back: number | "ttm"; per: Per; statement: StatementKey; go: DeskActions }) {
  const { t, lang } = useI18n();
  const F = t.fin.figure;
  const { state, retry } = useFinancials(symbol);
  const { state: filings } = useFilings(symbol);
  const columns = useMemo(() => (state.status === "ok" ? statementColumns(state.data, per) : null), [state, per]);

  if (state.status === "loading")
    return (
      <div className="space-y-3" aria-busy="true">
        <p role="status" className="sr-only">
          {t.fin.loading}
        </p>
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-9 w-28" />
        <Skeleton className="h-56 w-full" />
      </div>
    );
  if (state.status === "error") return <IssueNote issue={state.issue} onRetry={retry} />;
  const f = pickFigure(columns!, line, back, statement);
  if (!f) return <p className="text-sm text-muted-foreground">{fill(F.none, { l: t.fin.lines[line], s: symbol })}</p>;

  const { cik } = state.data;
  const row = STATEMENT_ROWS[statement].find((r) => r.key === line);
  const accn = f.cell.accn ?? f.column.period.accn ?? null;
  const filing = accn && filings.status === "ok" ? (filings.data.filings.find((x) => x.accn === accn) ?? null) : null;
  const form = filing?.form ?? f.cell.form ?? f.column.period.form ?? null;
  const filed = filing?.filed ?? f.cell.filed ?? f.column.period.filed ?? null;
  const money = (v: number) => (row?.kind === "perShare" ? `${v < 0 ? "−" : ""}$${fmtPerShare(Math.abs(v), lang)}` : row?.kind === "shares" ? fmtBig(v, lang) : `${v < 0 ? "−" : ""}$${fmtBig(Math.abs(v), lang)}`);
  const end = fmtDate(f.column.period.end, lang);
  // Free cash flow is ours: the filing prints the two lines it comes from.
  const parts: LineKey[] = line === "freeCashFlow" ? ["operatingCashFlow", "capex"] : [line];
  const asked = parts.flatMap((k): Asked[] => {
    const cell = f.column.cells[k];
    return cell ? [{ line: k, cell, start: f.column.period.start, end: f.column.period.end }] : [];
  });
  // The period's own report first: its discussion is about that period.
  const places = [...new Set([f.column.period.accn, accn].filter((x): x is string => !!x))];
  const span = f.column.kind === "ttm" ? F.ttm : statement === "balance" ? F.at : per === "quarterly" ? F.quarter : F.year;

  return (
    <div data-testid="figure-card" data-line={line} data-period={f.column.period.label}>
      <h2 className="section-title">{t.fin.lines[line]}</h2>
      <p className="mt-0.5 text-xs text-muted-foreground">{fill(span, { d: end })}</p>
      <p className="figure mt-3 text-display-sm" data-testid="figure-value">
        {money(f.cell.value!)}
      </p>
      <p className="mt-2 text-ui leading-relaxed text-muted-foreground tabular-nums">
        {f.change !== null && (
          <span className="block">
            {fill(per === "quarterly" ? F.vsQuarter : F.vsYear, { p: signed(f.change, lang) })}
          </span>
        )}
        {f.share !== null && <span className="block">{fill(statement === "balance" ? F.ofAssets : F.ofRevenue, { p: fmtPct(f.share, lang) })}</span>}
      </p>

      <h3 className="mt-6 flex items-baseline justify-between gap-3 text-ui font-semibold">
        {F.source}
        {accn && (
          <a href={filing ? filingDocUrl(cik, filing) : filingUrl(cik, accn)} target="_blank" rel="noopener noreferrer" className="link inline-flex min-h-11 items-center gap-1 text-xs font-normal sm:min-h-0">
            {F.original}
            <ExternalIcon size={12} />
          </a>
        )}
      </h3>
      <div className="mt-1.5 space-y-1.5 text-ui leading-relaxed text-muted-foreground">
        <Origin cell={f.cell} ttm={f.column.kind === "ttm"} balance={statement === "balance"} form={form} filed={filed ? fmtDate(filed, lang) : null} />
        {f.cell.splitAdjusted && <p>{fill(t.fin.splitTitle, { k: String(+f.cell.splitAdjusted.toFixed(4)) })}</p>}
        {f.cell.alt && <p>{fill(t.fin.altTitle, { v: money(f.cell.alt.value), concept: f.cell.alt.concept })}</p>}
      </div>
      {accn && f.column.kind !== "ttm" && <InFiling key={`${accn}-${line}-${f.column.period.end}`} symbol={symbol} line={line} accns={places} asked={asked} money={money} go={go} />}

      <History columns={columns!} line={line} statement={statement} picked={f} per={per} onPick={(b) => go.figure(line, b)} />
      <p className="mt-3 text-xs text-muted-foreground">
        {F.data} · {t.data.updated} <time dateTime={state.fetchedAt}>{fmtAsOf(state.fetchedAt, lang)}</time>
      </p>
    </div>
  );
}

/** Tagged in a filing, or how it was worked out. */
function Origin({ cell, ttm, balance, form, filed }: { cell: Cell; ttm: boolean; balance: boolean; form: string | null; filed: string | null }) {
  const { t } = useI18n();
  const F = t.fin.figure;
  const inFiling = form && filed ? fill(F.filed, { f: form, d: filed }) : null;
  const how = ttm ? (balance || !cell.derived ? F.ttmBalance : F.how.ttm) : cell.derived === "formula" && !cell.concept ? F.how.fcf : cell.derived ? F.how[cell.derived === "projection" ? "formula" : cell.derived] : null;
  return (
    <>
      {inFiling && <p>{inFiling}</p>}
      {how && <p>{how}</p>}
      {cell.concept && (
        <p>
          {F.tag} <code className="break-words font-mono text-2xs text-foreground">{cell.concept.replace(/([a-z])([A-Z])/g, "$1​$2")}</code>
        </p>
      )}
    </>
  );
}

/** The line in every period it was reported: a bar's length is the figure, and a row picks that period. */
function History({ columns, line, statement, picked, per, onPick }: { columns: ReturnType<typeof statementColumns>; line: LineKey; statement: StatementKey; picked: Figure; per: Per; onPick: (back: number | "ttm") => void }) {
  const { t, lang } = useI18n();
  const F = t.fin.figure;
  const rows = lineHistory(columns, line, statement, per === "annual" ? 10 : 12);
  if (rows.length < 2) return null;
  const kind = STATEMENT_ROWS[statement].find((r) => r.key === line)?.kind;
  const max = Math.max(...rows.map((r) => Math.abs(r.cell.value!))) || 1;
  const scale = pickScale(max);
  const fmt = (v: number) => (kind === "perShare" ? fmtPerShare(v, lang) : fmtScaled(v, scale, lang));
  return (
    <section className="mt-7" aria-label={F.history}>
      <h3 className="flex items-baseline justify-between gap-3 text-ui font-semibold">
        {per === "annual" ? F.everyYear : F.everyQuarter}
        <span className="text-xs font-normal text-muted-foreground">{kind === "perShare" ? t.fin.perShareUnit : kind === "shares" ? fill(t.fin.sharesUnit, { unit: t.fin.units[scale.unit] }) : fill(F.unit, { u: t.fin.units[scale.unit] })}</span>
      </h3>
      <ul className="mt-1.5">
        {rows.map((r) => {
          const on = r.column === picked.column;
          const v = r.cell.value!;
          return (
            <li key={r.column.period.end}>
              <button
                type="button"
                aria-pressed={on}
                onClick={() => onPick(backOf(columns, r.column))}
                className={`-mx-2 grid min-h-11 w-[calc(100%+1rem)] grid-cols-[4.75rem_1fr_4.5rem] items-center gap-2 rounded-md px-2 text-left text-ui tabular-nums sm:min-h-8 ${on ? "bg-info-bg font-semibold" : "hover:bg-muted"}`}
              >
                <span className={on ? "" : "text-muted-foreground"}>{r.column.period.label}</span>
                <span aria-hidden="true" className="h-2">
                  <span className="block h-full rounded-[2px]" style={{ width: `${Math.max(1, (Math.abs(v) / max) * 100)}%`, background: v < 0 ? "var(--chart-negative)" : "var(--chart-1)", opacity: on ? 1 : 0.45 }} />
                </span>
                <span className="text-right">{fmt(v)}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
