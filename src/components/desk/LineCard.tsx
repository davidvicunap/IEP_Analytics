"use client";

// The figure picked in Ratios or in Segments and KPIs, beside its table: a ratio with its formula
// and the lines behind it, a segment with the report that gives it, a figure from the company's own
// words with the sentence it was read from. Statement lines have their own card (FigureCard).
import { useMemo } from "react";
import { statementOf, type Per } from "@/lib/desk";
import { filingUrl } from "@/lib/secFinancials";
import { fmtAsOf, fmtDate } from "@/lib/format";
import { fill, useI18n } from "@/lib/i18n";
import { fmtLine, fmtUnit } from "@/lib/metricFormat";
import { growth, METRICS, over, unitOf, type DerivedKey } from "@/lib/metrics";
import { isKpi, isSegment, kpiLine, kpiPer, metricLine, segmentLine, segmentView, usable, type KpiId, type LineId, type SegmentId, type Series, type SeriesPoint } from "@/lib/metricSeries";
import { backOf, statementColumns } from "@/lib/statementColumns";
import { ExternalIcon } from "../icons";
import { useFinancials } from "../financialsHooks";
import { useIndustry } from "../metrics/RatiosView";
import { BreakText } from "../metrics/LineChart";
import { useCompanyKpis, useLineNames, useSegmentHistory, type Reports } from "../metrics/useLines";
import { IssueNote, Skeleton, buttonClass } from "../ui";
import Periods from "./Periods";
import type { DeskActions } from "./useDeskState";

interface Props<L extends LineId> {
  symbol: string;
  line: L;
  back: number | "ttm";
  per: Per;
  go: DeskActions;
}

export default function LineCard({ line, ...p }: Props<LineId>) {
  if (isSegment(line)) return <SegmentCard line={line} {...p} />;
  if (isKpi(line)) return <KpiCard line={line} {...p} />;
  return <MetricCard line={line as DerivedKey} {...p} />;
}

const HISTORY = { annual: 10, quarterly: 12, ttm: 12 } as const;

function Waiting() {
  const { t } = useI18n();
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
}

/** The asked period if the line has a figure there, else its newest one. */
const pointAt = (s: Series, back: number | "ttm"): SeriesPoint | null => {
  const asked = back === "ttm" ? null : s.points[s.points.length - 1 - back];
  return asked?.value != null ? asked : (s.points.findLast((p) => p.value !== null) ?? null);
};

function Head({ name, span, value, children }: { name: string; span: string; value: string; children?: React.ReactNode }) {
  return (
    <>
      <h2 className="section-title">{name}</h2>
      <p className="mt-0.5 text-xs text-muted-foreground">{span}</p>
      <p className="figure mt-3 text-display-sm" data-testid="figure-value">
        {value}
      </p>
      {children && <div className="mt-2 space-y-0.5 text-ui leading-relaxed text-muted-foreground tabular-nums">{children}</div>}
    </>
  );
}

function Foot({ at, source }: { at: string; source?: string }) {
  const { t, lang } = useI18n();
  return (
    <p className="mt-3 text-xs text-muted-foreground">
      {source ?? t.fin.figure.data} · {t.data.updated} <time dateTime={at}>{fmtAsOf(at, lang)}</time>
    </p>
  );
}

const useSpan = (per: Per) => {
  const { t, lang } = useI18n();
  const F = t.fin.figure;
  return (end: string, ttm = per === "ttm") => fill(ttm ? F.ttm : per === "quarterly" ? F.quarter : F.year, { d: fmtDate(end, lang) });
};

/** The line's every period, newest first. */
function Every({ s, per, picked, go, back = (p) => p.back }: { s: Series; per: Per; picked: SeriesPoint | null; go: DeskActions; back?: (p: SeriesPoint) => number }) {
  const { t, lang } = useI18n();
  const F = t.fin.figure;
  const breaks = new Set(s.breaks.map((b) => b.i));
  const rows = s.points
    .map((p, i) => ({ p, i }))
    .filter(({ p }) => p.value !== null)
    .reverse()
    .slice(0, HISTORY[per])
    .map(({ p, i }) => ({ key: p.end, label: p.label, value: p.value!, text: fmtLine(s.line, p.value, s.unit, "values", lang), on: p === picked, onPick: () => go.figure(s.line, back(p)), note: breaks.has(i) ? t.metrics.card.breakAt : undefined }));
  return <Periods title={per === "annual" ? F.everyYear : per === "quarterly" ? F.everyQuarter : t.metrics.card.each} name={F.history} rows={rows} />;
}

function MetricCard({ symbol, line, back, per, go }: Props<DerivedKey>) {
  const { t, lang } = useI18n();
  const R = t.ratios;
  const K = t.metrics.card;
  const { state, retry } = useFinancials(symbol);
  const industry = useIndustry(per === "annual" ? symbol : null);
  const span = useSpan(per);
  const fin = state.status === "ok" ? state.data : null;
  const cols = useMemo(() => (fin ? statementColumns(fin, per) : null), [fin, per]);
  const series = useMemo(() => (fin ? metricLine(fin, line, per, "values") : null), [fin, line, per]);
  if (state.status === "error") return <IssueNote issue={state.issue} onRetry={retry} />;
  if (!fin || !cols || !series || state.status !== "ok") return <Waiting />;

  const name = R.names[line];
  const def = METRICS[line];
  if (!usable(line, fin.type, "annual"))
    return (
      <>
        <h2 className="section-title">{name}</h2>
        <p className="mt-2 text-ui text-muted-foreground">{K.notHere}</p>
      </>
    );
  const p = back === "ttm" && cols.ttm ? null : pointAt(series, back);
  const col = p ? cols.actual[cols.actual.length - 1 - p.back] : back === "ttm" ? cols.ttm : null;
  if (!col) return <p className="text-ui text-muted-foreground">{fill(t.fin.figure.none, { l: name, s: symbol })}</p>;
  const value = p?.value ?? (col === cols.ttm ? def.compute({ at: (k) => col.cells[k]?.value ?? null, before: null }) : null);
  const newest = cols.actual.at(-1);
  // The industry is each company's latest year: beside an older figure it would compare two different years.
  const ind = col === newest && industry.state.status === "ok" ? industry.state.data : null;
  const i = ind?.industry[line];
  const note = (ind?.notes as Partial<Record<string, keyof typeof R.notes>> | undefined)?.[line];
  const growing = def.group === "growth";
  return (
    <div data-testid="figure-card" data-line={line} data-period={col.period.label}>
      <Head name={name} span={span(col.period.end, col.kind === "ttm")} value={fmtLine(line, value, def.unit, "values", lang)}>
        {value === null && <p>{fill(K.missing, { s: symbol, l: name, p: col.period.label })}</p>}
        {i && note !== "revenueAmbiguous" && <p>{fill(K.industry, { m: fmtLine(line, i.median, def.unit, "values", lang), p: i.percentile, n: i.n })}</p>}
        {note && <p className="text-warn">{R.notes[note]}</p>}
      </Head>
      <h3 className="mt-6 text-ui font-semibold">{K.how}</h3>
      <p className="mt-1.5 text-ui leading-relaxed text-muted-foreground">
        {R.formulas[line]}. {R.what[line]}
      </p>
      <h3 className="mt-5 text-ui font-semibold">{K.inputs}</h3>
      <ul className="mt-1.5" data-testid="figure-inputs">
        {def.lines.map((k) => {
          const v = col.cells[k]?.value ?? null;
          const before = growing ? (col.prev?.[k]?.value ?? null) : null;
          return (
            <li key={k} className="border-b border-border last:border-0">
              <button
                type="button"
                disabled={v === null}
                onClick={() => go.figure(k, backOf(cols, col))}
                className="-mx-2 flex min-h-11 w-[calc(100%+1rem)] items-center justify-between gap-3 rounded-md px-2 text-left text-ui hover:bg-muted disabled:hover:bg-transparent sm:min-h-9"
              >
                <span className="min-w-0">{t.fin.lines[k]}</span>
                <span className="shrink-0 text-right tabular-nums">
                  <span className={v === null ? "text-muted-foreground" : "font-medium underline decoration-border-strong underline-offset-4"}>{fmtUnit(v, unitOf(k), lang)}</span>
                  {before !== null && (
                    <span className="block text-2xs text-muted-foreground">
                      {fmtUnit(before, unitOf(k), lang)} {K.before}
                    </span>
                  )}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <Every s={series} per={per} picked={p} go={go} />
      <Foot at={state.fetchedAt} />
    </div>
  );
}

/** The report a figure was read from: opened here, or the original at the SEC. */
function Source({ accn, reports, cik, onOpen }: { accn: string; reports: Reports; cik: number; onOpen: (() => void) | null }) {
  const { t, lang } = useI18n();
  const F = t.fin.figure;
  const r = reports[accn];
  return (
    <>
      <h3 className="mt-6 flex items-baseline justify-between gap-3 text-ui font-semibold">
        {F.source}
        <a href={filingUrl(cik, accn)} target="_blank" rel="noopener noreferrer" className="link inline-flex min-h-11 items-center gap-1 text-xs font-normal sm:min-h-0">
          {F.original}
          <ExternalIcon size={12} />
        </a>
      </h3>
      {r && <p className="mt-1.5 text-ui text-muted-foreground">{fill(F.filed, { f: r.form, d: fmtDate(r.filed, lang) })}</p>}
      {r && onOpen && (
        <button type="button" onClick={onOpen} className={buttonClass("primary", true, "mt-3")}>
          {fill(F.open, { f: r.form })}
        </button>
      )}
    </>
  );
}

function SegmentCard({ symbol, line, back, per, go }: Props<SegmentId>) {
  const { t, lang } = useI18n();
  const K = t.metrics.card;
  const names = useLineNames();
  const span = useSpan(per);
  const { state, retry } = useSegmentHistory(symbol);
  const fin = useFinancials(symbol);
  const h = state.status === "ok" ? state.data : null;
  const f = fin.state.status === "ok" ? fin.state.data : null;
  const series = useMemo(() => (h ? segmentLine(symbol, h, line, per, "values") : null), [h, symbol, line, per]);
  if (state.status === "error") return <IssueNote issue={state.issue} onRetry={retry} />;
  if (!h) return <Waiting />;
  const l = h.lines.find((x) => x.id === line);
  if (!l && h.pending > 0) return <Waiting />;
  const p = series && pointAt(series, back);
  if (!l || !series || !p) return <p className="text-ui text-muted-foreground">{fill(K.gone, { s: symbol })}</p>;

  const at = series.points.indexOf(p);
  const x = segmentView(l, h, per).points[at];
  const change = growth(x?.base, p.value);
  const profit = l.kind === "profit";
  const share = segmentLine(symbol, h, line, per, "common", f)?.points[at]?.value ?? null;
  const b = series.breaks.find((k) => k.i === at);
  const how = x?.how as keyof typeof K.difference | undefined;
  return (
    <div data-testid="figure-card" data-line={line} data-period={p.label}>
      <Head name={names.segment(l)} span={`${profit ? t.fin.lines.operatingIncome : t.fin.lines.revenue}. ${span(p.end)}`} value={fmtUnit(p.value, "usd", lang)}>
        {change !== null && <p>{fill(per === "quarterly" ? t.fin.figure.vsQuarter : t.fin.figure.vsYear, { p: fmtUnit(change, "pct", lang, { sign: true }) })}</p>}
        {share !== null && <p>{fill(profit ? K.ofOwn : K.ofRevenue, { p: fmtUnit(share, "pct", lang) })}</p>}
        {per === "ttm" ? <p>{t.fin.figure.how.ttm}</p> : how && K.difference[how] && <p>{K.difference[how]}</p>}
        {b && (
          <p>
            <BreakText b={b} name={names.segment(l)} at={p.label} unit="usd" reports={h.reports} />
          </p>
        )}
      </Head>
      {p.accn && <Source accn={p.accn} reports={h.reports} cik={h.cik} onOpen={() => go.doc(p.accn!)} />}
      <Every s={series} per={per} picked={p} go={go} />
      <Foot at={state.status === "ok" ? state.fetchedAt : ""} />
    </div>
  );
}

function KpiCard({ symbol, line, back, per, go }: Props<KpiId>) {
  const { t, lang } = useI18n();
  const K = t.metrics.card;
  const names = useLineNames();
  const p2 = kpiPer(per);
  const span = useSpan(p2);
  const { state, retry } = useCompanyKpis(symbol);
  const k = state.status === "ok" ? state.data : null;
  const series = useMemo(() => (k ? kpiLine(symbol, k, line, per) : null), [k, symbol, line, per]);
  if (state.status === "error") return <IssueNote issue={state.issue} onRetry={retry} />;
  if (!k) return <Waiting />;
  const l = k.lines.find((x) => x.id === line);
  if (!l && k.pending > 0) return <Waiting />;
  const p = series && pointAt(series, back);
  if (!l || !series || !p) return <p className="text-ui text-muted-foreground">{fill(K.gone, { s: symbol })}</p>;
  const b = series.breaks.find((x) => x.i === series.points.indexOf(p));
  const open = () => go.doc(p.accn!, p.block === undefined ? undefined : { at: { block: p.block, row: null, cell: null } });
  return (
    <div data-testid="figure-card" data-line={line} data-period={p.label}>
      <Head name={names.kpi(l)} span={span(p.end, false)} value={fmtLine(line, p.value, l.unit, "values", lang)}>
        {b && (
          <p>
            <BreakText b={b} name={names.kpi(l)} at={p.label} unit={l.unit} reports={k.reports} />
          </p>
        )}
      </Head>
      {p.quote && (
        <section className="mt-6" data-testid="figure-quote">
          <h3 className="text-ui font-semibold">{K.whatSaid}</h3>
          <blockquote lang="en" className="mt-2 border-l-2 border-border-strong pl-3 text-ui leading-relaxed">
            {p.quote}
          </blockquote>
        </section>
      )}
      {p.accn && <Source accn={p.accn} reports={k.reports} cik={k.cik} onOpen={open} />}
      <Every s={series} per={p2} picked={p} go={go} />
      <Foot source={K.textSource} at={state.status === "ok" ? state.fetchedAt : ""} />
    </div>
  );
}
