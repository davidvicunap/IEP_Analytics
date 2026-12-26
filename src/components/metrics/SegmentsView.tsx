"use client";

// Numbers › Segments and KPIs: what the company's own reports say about the parts of the business.
// First its revenue by segment, region or product line, joined from every 10-K and 10-Q of the last
// ten years (lib/segmentHistory.ts); then the figures it gives only in words, each with its sentence
// (lib/companyKpis.ts).
//
// Primary action: chart a part of the business. Hierarchy: the breakdown's newest period; its
// history; the figures in the company's own words. Left out: a joined line where the company
// changed how it measures one, and any figure without the filing it came from.
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { DeskState } from "@/lib/desk";
import type { FinancialsPayload } from "@/lib/financials";
import { fmtDate, fmtFixed } from "@/lib/format";
import { fill, useI18n } from "@/lib/i18n";
import { findLine } from "@/lib/findLine";
import { fmtLine } from "@/lib/metricFormat";
import { isKpi, isSegment, kpiLine, kpiPer, readingOf, type LineId, type Series } from "@/lib/metricSeries";
import { kindsOf, segmentSays, segmentTable, type SegmentRow, type SegmentTable } from "@/lib/segmentTable";
import type { SegmentHistoryPayload } from "@/lib/segmentsData";
import type { KpisPayload } from "@/lib/companyKpisData";
import type { DeskActions } from "../desk/useDeskState";
import { useFinancials } from "../financialsHooks";
import { IssueNote, Segmented, Skeleton, SourceNote } from "../ui";
import ChartAbove, { type LineGroup } from "./ChartAbove";
import Controls from "./Controls";
import { BreakText } from "./LineChart";
import LinesTable, { type LineRow } from "./LinesTable";
import { metricGroups, useMetricOptions } from "./options";
import { useCompanyKpis, useLineNames, useSegmentHistory } from "./useLines";

type Names = ReturnType<typeof useLineNames>;

export default function SegmentsView({ symbol, title, state: desk, go }: { symbol: string; title: React.ReactNode; state: DeskState; go: DeskActions }) {
  const { t } = useI18n();
  const S = t.metrics.segments;
  const { per, years, mode } = desk;
  const names = useLineNames();
  const fin = useFinancials(symbol);
  const seg = useSegmentHistory(symbol);
  const kpi = useCompanyKpis(symbol);
  const f = fin.state.status === "ok" ? fin.state.data : null;
  const h = seg.state.status === "ok" ? seg.state.data : null;
  const k = kpi.state.status === "ok" ? kpi.state.data : null;
  const options = useSegmentOptions(f, h, k, desk, names);
  const missing = useAsked(symbol, desk, go, f, h, k, names);
  const picked = desk.line && !desk.doc ? { line: desk.line, back: desk.back } : null;

  return (
    <div data-testid="segments-view">
      <div className="flex min-h-11 items-center justify-between gap-x-3 sm:min-h-9">
        {title}
        <Controls per={per} years={years} mode={mode} go={go} />
      </div>
      {missing && (
        <p role="status" className="mt-3 text-ui" data-testid="find-missing">
          {fill(t.metrics.noMatch, { s: symbol, q: missing })}
        </p>
      )}
      {desk.chart && <ChartAbove symbol={symbol} ask={desk.chart} reading={desk} options={options} go={go} />}
      <section aria-labelledby="seg-title" className="mt-4">
        <h3 id="seg-title" className="section-title">
          {fill(S.title, { s: symbol })}
        </h3>
        {seg.state.status === "error" ? (
          <IssueNote className="mt-3" issue={seg.state.issue} onRetry={seg.retry} />
        ) : fin.state.status === "error" ? (
          <IssueNote className="mt-3" issue={fin.state.issue} onRetry={fin.retry} />
        ) : !h || !f ? (
          <div className="mt-3" aria-busy="true">
            <p role="status" className="text-ui text-muted-foreground">
              {S.loading}
            </p>
            <Skeleton className="mt-3 h-9 w-64" />
            {Array.from({ length: 6 }, (_, i) => (
              <div key={i} className="flex h-9 items-center justify-between border-t border-border">
                <Skeleton className="h-3.5 w-40" />
                <Skeleton className="h-3.5 w-1/2" />
              </div>
            ))}
          </div>
        ) : (
          <Breakdown symbol={symbol} fin={f} h={h} desk={desk} go={go} names={names} picked={picked} at={seg.state.status === "ok" ? seg.state.fetchedAt : undefined} />
        )}
      </section>
      <section aria-labelledby="kpi-title" className="mt-10">
        <h3 id="kpi-title" className="section-title">
          {t.metrics.kpis.title}
        </h3>
        <p className="mt-1 max-w-[68ch] text-ui leading-relaxed text-muted-foreground">{fill(t.metrics.kpis.intro, { s: symbol })}</p>
        {kpi.state.status === "error" ? (
          <IssueNote className="mt-3" issue={kpi.state.issue} onRetry={kpi.retry} />
        ) : !k ? (
          <div className="mt-3" aria-busy="true">
            <p role="status" className="text-ui text-muted-foreground">
              {t.metrics.kpis.loading}
            </p>
            <Skeleton className="mt-3 h-40 w-full" />
          </div>
        ) : (
          <Kpis symbol={symbol} k={k} desk={desk} go={go} names={names} picked={picked} at={kpi.state.status === "ok" ? kpi.state.fetchedAt : undefined} />
        )}
      </section>
    </div>
  );
}

/** "msft azure growth" from the command box: charts the line those words name once the lines are in, or says there's none. */
function useAsked(symbol: string, desk: DeskState, go: DeskActions, f: FinancialsPayload | null, h: SegmentHistoryPayload | null, k: KpisPayload | null, names: Names): string | null {
  const [missing, setMissing] = useState<string | null>(null);
  const { find } = desk;
  useEffect(() => {
    if (!find || !h || !k) return;
    const lines = [
      ...k.lines.map((l) => ({ id: l.id as LineId, text: [names.kpi(l), l.label, ...l.formerly, l.measure === "growth" ? "growth crecimiento" : ""].join(" "), change: l.measure === "growth" })),
      ...h.lines.filter((l) => !l.item).map((l) => ({ id: l.id as LineId, text: [names.segment(l), l.label, ...l.formerly, t0[l.kind]].join(" "), change: false })),
    ];
    const hit = findLine(find, lines);
    // Not there yet: a report still to read may bring it.
    if (!hit && (h.pending > 0 || k.pending > 0)) return;
    if (hit) {
      setMissing(null);
      go.found(hit.id, hit.asChange);
    } else {
      setMissing(find);
      go.found(null, false);
    }
  }, [find, h, k, names, go, symbol, f]);
  return missing;
}
const t0 = { segments: "segment segmento revenue ingresos", regions: "region revenue ingresos", products: "product producto revenue ingresos", profit: "operating income profit beneficio operativo" };

/** What can join a segment or a KPI on the chart: the company's other lines of that kind, and its totals in the same unit. */
function useSegmentOptions(f: FinancialsPayload | null, h: SegmentHistoryPayload | null, k: KpisPayload | null, desk: DeskState, names: Names): LineGroup[] {
  const { t } = useI18n();
  const forMetric = useMetricOptions(f, desk);
  const { chart, per, mode } = desk;
  return useMemo(() => {
    if (!chart || !f) return [];
    const { line } = chart;
    const texts = { statements: t.fin.statements, groups: t.ratios.groups, name: names.metric };
    if (isSegment(line) && h) {
      const kind = line.slice(0, line.indexOf(":"));
      const unit = readingOf(line, "usd", mode) === "values" ? "usd" : "pct";
      const kinds = [kind, ...(["segments", "regions", "products", "profit"] as const).filter((x) => x !== kind)] as (keyof typeof t.metrics.segments.kinds)[];
      return [...kinds.map((x) => ({ label: t.metrics.segments.kinds[x], lines: h.lines.filter((l) => l.kind === x).map((l) => ({ id: l.id as LineId, label: names.segment(l) })) })), ...metricGroups(f, unit, per, mode, texts)].filter((g) => g.lines.length > 0);
    }
    if (isKpi(line) && k) {
      const unit = k.lines.find((l) => l.id === line)?.unit ?? "pct";
      return [{ label: t.metrics.kpis.title, lines: k.lines.filter((l) => l.unit === unit).map((l) => ({ id: l.id as LineId, label: names.kpi(l) })) }, ...(unit === "count" ? [] : metricGroups(f, unit, per, "values", texts))].filter((g) => g.lines.length > 0);
    }
    return forMetric;
  }, [chart, f, h, k, per, mode, names, t, forMetric]);
}

interface PartProps {
  symbol: string;
  desk: DeskState;
  go: DeskActions;
  names: Names;
  picked: { line: LineId; back: number | "ttm" } | null;
  at?: string;
}

function Breakdown({ symbol, fin, h, desk, go, names, picked, at }: PartProps & { fin: FinancialsPayload; h: SegmentHistoryPayload }) {
  const { t, lang } = useI18n();
  const S = t.metrics.segments;
  const { per, years, mode } = desk;
  const [showOld, setShowOld] = useState(false);
  const kinds = kindsOf(h);
  // The breakdown asked for, else the one with the line on screen, else the company's first.
  const of = (l: LineId | null) => kinds.find((k) => l?.startsWith(`${k}:`)) ?? (l?.startsWith("profit:") ? "segments" : undefined);
  const kind = (desk.by && kinds.includes(desk.by) ? desk.by : undefined) ?? of(desk.chart?.line ?? null) ?? of(desk.line) ?? kinds[0];
  const table = kind ? segmentTable(h, fin, kind, per, years, mode) : null;
  const more = h.pending > 0 && (
    <p role="status" className="mt-3 text-ui text-muted-foreground" data-testid="segments-pending">
      {fill(S.more, { n: h.pending })}
    </p>
  );
  if (!kind || !table)
    return (
      <>
        {more || <p className="mt-3 max-w-[68ch] text-ui leading-relaxed text-muted-foreground">{fill(Object.keys(h.reports).length || h.failed ? S.none : S.no10k, { s: symbol })}</p>}
      </>
    );
  const says = segmentSays(h, fin, kind);
  const pct = (v: number) => `${fmtFixed(v * 100, lang, 0)}%`;
  const sentences = [
    says.largest && fill(S.largest, { l: names.segment(says.largest.line), p: pct(says.largest.share), y: says.largest.year }),
    says.fastest && fill(S.fastest, { l: names.segment(says.fastest.line), g: pct(says.fastest.rate), a: says.fastest.from, b: says.fastest.to, p: pct(says.fastest.share) }),
    says.shrank && fill(S.shrank, { l: names.segment(says.shrank.line), g: pct(-says.shrank.rate), a: says.shrank.from, b: says.shrank.to }),
  ].filter(Boolean);
  const row = (r: SegmentRow): LineRow => ({
    key: r.line.id,
    id: r.line.id as LineId,
    name: names.segment(r.line),
    muted: r.line.item,
    sub: r.line.formerly.length > 0 ? fill(S.formerly, { l: r.line.formerly[0] }) : undefined,
    cells: cellsOf(r.series, table.from, mode, lang),
  });
  const own = (key: string, name: string, values: (number | null)[], strong: boolean): LineRow => ({
    key,
    id: strong ? "revenue" : null,
    name,
    strong,
    muted: !strong,
    rule: strong,
    cells: values.map((value, i) => ({ value, text: value === null ? "—" : fmtLine("revenue", value, mode === "values" ? "usd" : "pct", mode, lang), back: values.length - 1 - i })),
  });
  const breaks = [...table.rows, ...table.old, ...table.profit].flatMap((r) => r.series.breaks.filter((b) => b.i > table.from).map((b) => ({ r, b })));
  const rows: LineRow[] = [...table.rows.map(row), ...(showOld ? table.old.map(row) : []), ...(table.rest ? [own("rest", S.rest, table.rest, false)] : []), ...(mode === "common" ? [] : [own("total", S.total, table.total, true)])];

  return (
    <>
      {kinds.length > 1 && (
        <div className="mt-3">
          <Segmented fill label={S.by} value={kind} onChange={go.by} options={kinds.map((k) => ({ value: k, label: S.kinds[k] }))} />
        </div>
      )}
      {more}
      {table.rows.length === 0 ? (
        <p className="mt-3 text-ui text-muted-foreground">{fill(t.metrics.chart.noneIn, { s: symbol, l: S.kinds[kind] })}</p>
      ) : (
        <div className="mt-3">
          <LinesTable
            caption={fill(S.table, { k: S.kinds[kind], s: symbol })}
            corner={<span className="sr-only">{S.line}</span>}
            periods={table.periods.map((p) => ({ key: p.end, label: p.label, title: fmtDate(p.end, lang) }))}
            groups={[
              {
                key: "lines",
                rows,
                foot: table.old.length > 0 && (
                  <button type="button" aria-expanded={showOld} onClick={() => setShowOld((v) => !v)} className="link inline-flex min-h-11 items-center text-ui sm:min-h-9">
                    {table.old.length === 1 ? S.old.one : fill(S.old.many, { n: table.old.length })}
                  </button>
                ),
              },
              ...(table.profit.length > 0 ? [{ key: "profit", label: mode === "common" ? S.margin : S.kinds.profit, rows: table.profit.map(row) }] : []),
            ]}
            picked={picked}
            onPick={go.figure}
            charted={desk.chart?.line ?? null}
            onChart={go.chart}
            derivedMark={t.fin.derivedMark}
          />
        </div>
      )}
      {sentences.length > 0 && (
        <ul className="mt-4 max-w-[68ch] space-y-1.5 text-ui leading-relaxed" data-testid="segments-says">
          {sentences.map((s) => (
            <li key={s as string} className="num">
              {s}
            </li>
          ))}
        </ul>
      )}
      <Notes table={table} breaks={breaks} h={h} names={names} />
      <SourceNote
        className="mt-3"
        source={
          <>
            {S.source}
            {" · "}
            <Link href="/methodology#segments" className="link">
              {S.how}
            </Link>
          </>
        }
        asOf={at}
      />
    </>
  );
}

function Notes({ table, breaks, h, names }: { table: SegmentTable; breaks: BreakAt[]; h: SegmentHistoryPayload; names: Names }) {
  const { t, lang } = useI18n();
  const S = t.metrics.segments;
  return (
    <div className="mt-3 max-w-[80ch] space-y-1 text-xs leading-relaxed text-muted-foreground" data-testid="segments-notes">
      {/* One filing usually restates every line at once: one note for all of them. */}
      {groupBreaks(breaks).map((g) => {
        const [{ r, b }] = g;
        const at = table.periods[b.i - table.from]?.label ?? "";
        return (
          <p key={`${r.line.id}-${b.i}`}>
            {g.length === 1 || b.why === "renamed" ? (
              <BreakText b={b} name={r.line.kind === "profit" ? fill(S.profitOf, { l: names.segment(r.line) }) : names.segment(r.line)} at={at} unit="usd" reports={h.reports} />
            ) : (
              <>
                {fill(h.reports[b.accn] ? S.restated : S.restatedShort, { k: S.kinds[r.line.kind], p: at, q: b.period, f: h.reports[b.accn]?.form ?? "", d: h.reports[b.accn] ? fmtDate(h.reports[b.accn].filed, lang) : "" })}{" "}
                {g.map(({ r: x, b: y }) => (y.why === "restated" ? fill(S.fromTo, { l: names.segment(x.line), was: fmtLine("revenue", y.was, "usd", "values", lang), now: fmtLine("revenue", y.now, "usd", "values", lang) }) : "")).join("; ")}.
              </>
            )}
          </p>
        );
      })}
      {breaks.length > 0 && <p>{S.breakNote}</p>}
      {table.overlap && <p>{S.overlap}</p>}
      {h.failed > 0 && <p>{fill(S.failed, { n: h.failed })}</p>}
      <p>{S.pickNote}</p>
      <p>{S.derivedNote}</p>
    </div>
  );
}

type BreakAt = { r: SegmentRow; b: Series["breaks"][number] };
/** Breaks of the same kind of line, in the same period, told by the same filing. */
function groupBreaks(breaks: readonly BreakAt[]): BreakAt[][] {
  const by = new Map<string, BreakAt[]>();
  for (const x of breaks) {
    const key = x.b.why === "restated" ? [x.r.line.kind, x.b.i, x.b.accn, x.b.period].join("|") : `${x.r.line.id}|${x.b.i}`;
    by.set(key, [...(by.get(key) ?? []), x]);
  }
  return [...by.values()];
}

const cellsOf = (s: Series, from: number, mode: DeskState["mode"], lang: "es" | "en") => {
  const breaks = new Set(s.breaks.map((b) => b.i));
  return s.points.slice(from).map((p, i) => ({ value: p.value, text: fmtLine(s.line, p.value, s.unit, mode, lang), back: p.back, derived: p.derived && mode === "values", breakHere: breaks.has(from + i) }));
};

/** How many lines show before "Show all": a bank's reports give forty. */
const FIRST = 12;

function Kpis({ symbol, k, desk, go, names, picked, at }: PartProps & { k: KpisPayload }) {
  const { t, lang } = useI18n();
  const K = t.metrics.kpis;
  const [all, setAll] = useState(false);
  const [showOld, setShowOld] = useState(false);
  const { per, years } = desk;
  const view = useMemo(() => {
    const p = kpiPer(per);
    const { periods } = k[p];
    const series = k.lines.flatMap((l) => {
      const s = kpiLine(symbol, k, l.id, per);
      return s?.points.some((x) => x.value !== null) ? [{ l, s }] : [];
    });
    const first = periods.findIndex((_, i) => series.some(({ s }) => s.points[i].value !== null));
    const max = years === "all" ? periods.length : Number(years) * (p === "annual" ? 1 : 4);
    const from = first < 0 ? periods.length : Math.max(first, periods.length - max);
    const newest = periods.findLastIndex((_, i) => series.some(({ s }) => s.points[i].value !== null));
    const lately = (s: Series) => s.points.slice(Math.max(0, newest - (p === "annual" ? 0 : 3)), newest + 1).some((x) => x.value !== null);
    const inView = series.filter(({ s }) => s.points.slice(from).some((x) => x.value !== null));
    return { from, periods: periods.slice(from), rows: inView.filter(({ s }) => lately(s)), old: inView.filter(({ s }) => !lately(s)) };
  }, [k, symbol, per, years]);

  const more = k.pending > 0 && (
    <p role="status" className="mt-3 text-ui text-muted-foreground" data-testid="kpis-pending">
      {fill(t.metrics.segments.more, { n: k.pending })}
    </p>
  );
  if (k.lines.length === 0) return <>{more || <p className="mt-3 max-w-[68ch] text-ui leading-relaxed text-muted-foreground">{K.none}</p>}</>;
  const row = ({ l, s }: (typeof view.rows)[number]): LineRow => ({
    key: l.id,
    id: l.id,
    name: names.kpi(l),
    sub: [l.measure === "amount" ? K.units[l.unit] : null, l.formerly.length ? fill(t.metrics.segments.formerly, { l: l.formerly[0] }) : null].filter(Boolean).join(" · ") || undefined,
    cells: cellsOf(s, view.from, "values", lang),
  });
  // The charted line is always in sight.
  const shown = all ? view.rows : view.rows.filter((r, i) => i < FIRST || r.l.id === desk.chart?.line || r.l.id === desk.line);
  const toggle = "link inline-flex min-h-11 items-center text-ui sm:min-h-9";
  return (
    <>
      {more}
      {view.rows.length + view.old.length > 0 && (
        <div className="mt-3">
          <LinesTable
            caption={fill(K.table, { s: symbol })}
            corner={<span className="sr-only">{t.metrics.segments.line}</span>}
            periods={view.periods.map((p) => ({ key: p.end, label: p.label, title: fmtDate(p.end, lang) }))}
            groups={[
              {
                key: "kpis",
                rows: [...shown.map(row), ...(showOld ? view.old.map(row) : [])],
                foot: (view.rows.length > FIRST || view.old.length > 0) && (
                  <span className="flex flex-wrap gap-x-5">
                    {view.rows.length > FIRST && (
                      <button type="button" aria-expanded={all} onClick={() => setAll((v) => !v)} className={toggle}>
                        {all ? K.all.less : fill(K.all.more, { n: view.rows.length })}
                      </button>
                    )}
                    {view.old.length > 0 && (
                      <button type="button" aria-expanded={showOld} onClick={() => setShowOld((v) => !v)} className={toggle}>
                        {view.old.length === 1 ? K.old.one : fill(K.old.many, { n: view.old.length })}
                      </button>
                    )}
                  </span>
                ),
              },
            ]}
            picked={picked}
            onPick={go.figure}
            charted={desk.chart?.line ?? null}
            onChart={go.chart}
          />
        </div>
      )}
      <div className="mt-3 max-w-[80ch] space-y-1 text-xs leading-relaxed text-muted-foreground">
        {per === "ttm" && <p>{K.ttm}</p>}
        {k.failed > 0 && <p>{fill(t.metrics.segments.failed, { n: k.failed })}</p>}
        <p>{K.pickNote}</p>
      </div>
      <SourceNote
        className="mt-3"
        source={
          <>
            {K.source}
            {" · "}
            <Link href="/methodology#company-kpis" className="link">
              {K.how}
            </Link>
          </>
        }
        asOf={at}
      />
    </>
  );
}
