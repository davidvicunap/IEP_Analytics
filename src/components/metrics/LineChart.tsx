"use client";

// Up to five lines over time on one scale: any metric, segment or figure from a report's text, for
// any company. The list above the plot is the legend and the readout in one: each line's colour,
// name and its figure in the period under the pointer, with a way to the filing behind it. Where a
// company starts measuring a line another way the line stops, and the reason is written below.
//
// Primary action: read one period across the lines. Hierarchy: the lines' figures; their shape;
// where a line stops and why. Left out: a second axis, smoothing, a joined line across a break,
// a value on every point.
import Link from "next/link";
import { useMemo, useState } from "react";
import { numbersHref, type Years } from "@/lib/desk";
import type { Mode } from "@/lib/financialsView";
import { fmtDate } from "@/lib/format";
import { fill, useI18n } from "@/lib/i18n";
import { nearestPoint, niceScale, runsOf, spanOf, spread, stopsOf, timeOf, within } from "@/lib/lineChart";
import { fmtLine, fmtTick, fmtUnit } from "@/lib/metricFormat";
import { shownPoints, type LineId, type Per, type Series, type SeriesPoint, type SeriesUnit } from "@/lib/metricSeries";
import { CloseIcon } from "../icons";
import { IssueNote, SourceNote, Skeleton } from "../ui";
import { DataTable, RowHeader, Td, Th } from "../ui/table";
import type { LineState, Reports } from "./useLines";

export const slotColor = (slot: number) => `var(--series-${slot + 1})`;

type Drawn = LineState & { status: "ok"; shown: Series; label: string };

export interface LineChartProps {
  lines: LineState[];
  per: Per;
  years: Years;
  mode: Mode;
  /** The company whose page this is: its figures open beside the table, others on their own page. */
  symbol?: string;
  onFigure?: (line: LineId, back: number) => void;
  onRemove?: (slot: number) => void;
  /** Offered when lines of different units share the chart. */
  onChange?: () => void;
  /** Without the table and the notes' heading: a chart among others on a board. */
  compact?: boolean;
  /** The chart's name for people who can't see it. */
  label: string;
}

/** What tells the lines apart: the company when they are one line, the line when they are one company's. */
export function labelsOf(lines: readonly Pick<LineState, "symbol" | "line" | "name">[]): string[] {
  const oneSymbol = lines.every((l) => l.symbol === lines[0]?.symbol);
  const oneLine = lines.every((l) => l.line === lines[0]?.line);
  return lines.map((l) => (oneLine && !oneSymbol ? l.symbol : oneSymbol ? l.name : `${l.symbol} ${l.name}`));
}

function drawing(lines: LineState[], per: Per, years: Years) {
  const ok = lines.filter((l): l is LineState & { status: "ok" } => l.status === "ok");
  const unit: SeriesUnit = ok[0]?.series.unit ?? "pct";
  const labels = labelsOf(lines);
  const drawn = lines.flatMap((l, i): Drawn[] => (l.status === "ok" && l.series.unit === unit ? [{ ...l, shown: shownPoints(l.series, per, years), label: labels[i] }] : []));
  return { ok, unit, labels, drawn, stops: stopsOf(drawn.map((d) => d.shown), within(per)) };
}

/** Period names along the bottom: the company's own fiscal years, or the calendar's. */
function periodTicks(drawn: Drawn[], own: boolean, from: number, to: number): { at: number; label: string }[] {
  if (!drawn.length || to === from) return [];
  if (own) return drawn[0].shown.points.map((p) => ({ at: timeOf(p), label: p.label }));
  const out = [];
  // One that falls at the very start would run into the next.
  for (let year = new Date(from + (to - from) * 0.03).getUTCFullYear() + 1; Date.UTC(year, 0, 1) <= to; year++) out.push({ at: Date.UTC(year, 0, 1), label: String(year) });
  return out;
}

export default function LineChart({ lines, per, years, mode, symbol, onFigure, onRemove, onChange, compact = false, label }: LineChartProps) {
  const { t, lang } = useI18n();
  const C = t.metrics.chart;
  const [picked, setPicked] = useState<number | null>(null);

  // The first line that is in sets the unit; one in another unit says so in the list instead.
  const { ok, unit, labels, drawn, stops } = useMemo(() => drawing(lines, per, years), [lines, per, years]);
  const days = within(per);
  // Every line's own dates: companies close their books on different days.
  const [from, to] = spanOf(drawn.map((d) => d.shown));
  // It opens on the last period with a figure: a line the company stopped giving still says its last one.
  const at = picked !== null && stops.includes(picked) ? picked : (stops.findLast((s) => drawn.some((d) => (nearestPoint(d.shown.points, s, days)?.value ?? null) !== null)) ?? to);
  const scale = niceScale(drawn.flatMap((d) => d.shown.points.flatMap((p) => (p.value === null ? [] : [p.value]))), unit);

  const x = (time: number) => (to === from ? 50 : ((time - from) / (to - from)) * 100);
  const y = (v: number) => 100 - ((v - scale.min) / (scale.max - scale.min)) * 100;
  const step = scale.ticks.length > 1 ? scale.ticks[1] - scale.ticks[0] : 1;
  const point = (d: Drawn): SeriesPoint | null => nearestPoint(d.shown.points, at, days);
  const value = (d: Drawn, v: number | null) => fmtLine(d.line, v, unit, mode, lang);
  const move = (by: number) => {
    const i = stops.reduce((best, s, k) => (Math.abs(s - at) < Math.abs(stops[best] - at) ? k : best), 0);
    setPicked(stops[Math.min(stops.length - 1, Math.max(0, i + by))]);
  };
  const pick = (clientX: number, el: HTMLElement) => {
    const box = el.getBoundingClientRect();
    const time = from + Math.min(1, Math.max(0, (clientX - box.left) / box.width)) * (to - from);
    setPicked(stops.reduce((best, s) => (Math.abs(s - time) < Math.abs(best - time) ? s : best), stops[0]));
  };

  const one = new Set(drawn.map((d) => d.symbol)).size === 1;
  const ticks = periodTicks(drawn, one && per === "annual", from, to);
  const every = Math.ceil(ticks.length / 10);
  const everyPhone = Math.ceil(ticks.length / 4);

  // Labels at the lines' ends, when there are few enough to follow.
  const ends = drawn.flatMap((d) => {
    const last = d.shown.points.findLast((p) => p.value !== null);
    return last ? [{ d, y: y(last.value!) }] : [];
  });
  const direct = drawn.length > 1 && drawn.length <= 4;
  const endAt = direct ? spread(ends.map((e) => e.y), 8) : [];

  const breaks = drawn.flatMap((d) => d.shown.breaks.map((b) => ({ d, b, at: b.i > 0 ? (timeOf(d.shown.points[b.i - 1]) + timeOf(d.shown.points[b.i])) / 2 : timeOf(d.shown.points[b.i]) })));
  const pending = Math.max(0, ...ok.map((l) => l.pending));
  const fetchedAt = ok.map((l) => l.fetchedAt).sort()[0];
  const kpiYears = per === "ttm" && drawn.some((d) => d.line.startsWith("kpi:"));

  return (
    <div data-testid="line-chart">
      <ul className={compact ? "space-y-0.5" : "max-w-[34rem] space-y-0.5"} aria-label={C.table}>
        {lines.map((l, i) => {
          const d = drawn.find((x) => x.slot === l.slot);
          const p = d && point(d);
          return (
            <li key={l.slot} data-line={l.line} data-symbol={l.symbol} className="flex min-h-11 items-center gap-x-2 text-ui sm:min-h-7">
              <span aria-hidden="true" className="h-0.5 w-4 shrink-0 rounded" style={{ background: d ? slotColor(l.slot) : "var(--border-strong)" }} />
              <span className="min-w-0 truncate" title={labels[i]}>
                {labels[i]}
              </span>
              {l.status === "loading" ? (
                <span role="status" className="flex items-center">
                  <span className="sr-only">{fill(C.loading, { l: labels[i] })}</span>
                  <Skeleton className="h-4 w-24" />
                </span>
              ) : l.status === "error" ? (
                <IssueNote issue={l.issue} onRetry={l.retry} />
              ) : l.status === "missing" ? (
                <span className="text-xs text-muted-foreground">{fill(l.why === "byQuarter" ? C.byQuarter : C.none, { s: l.symbol, l: l.name })}</span>
              ) : !d ? (
                <span className="text-xs text-muted-foreground">
                  {fill(C.unit, { l: labels[i] })}{" "}
                  {onChange && (
                    <button type="button" onClick={onChange} className="link inline-flex min-h-11 items-center sm:min-h-6">
                      {C.asChange}
                    </button>
                  )}
                </span>
              ) : (
                <>
                  <span className="ml-auto whitespace-nowrap text-xs text-muted-foreground tabular-nums">{p?.label ?? "—"}</span>
                  <FigureLink d={d} p={p ?? null} text={value(d, p?.value ?? null)} per={per} years={years} mode={mode} own={symbol} onFigure={onFigure} />
                </>
              )}
              {onRemove && lines.length > 1 && l.slot === 0 && <span aria-hidden="true" className="w-11 shrink-0 sm:w-7" />}
              {onRemove && l.slot > 0 && (
                <button type="button" onClick={() => onRemove(l.slot)} aria-label={fill(C.remove, { l: labels[i] })} title={fill(C.remove, { l: labels[i] })} className={`-my-1 grid size-11 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground sm:size-7 ${d ? "" : "ml-auto"}`}>
                  <CloseIcon size={14} />
                </button>
              )}
            </li>
          );
        })}
      </ul>

      {ok.length === 0 && lines.some((l) => l.status === "loading") ? (
        <Skeleton className={`mt-3 w-full ${compact ? "h-44" : "h-56 sm:h-64"}`} />
      ) : drawn.length === 0 || stops.length === 0 ? null : (
        <div className="mt-3 grid grid-cols-[auto_minmax(0,1fr)_auto] gap-x-2">
          <div className={`relative w-12 ${compact ? "h-44" : "h-56 sm:h-64"}`} aria-hidden="true">
            {scale.ticks.map((v) => (
              <span key={v} className="absolute right-0 -translate-y-1/2 whitespace-nowrap text-2xs text-muted-foreground tabular-nums" style={{ top: `${y(v)}%` }}>
                {fmtTick(v, unit, lang, step)}
              </span>
            ))}
          </div>
          <div
            className={`relative cursor-crosshair touch-pan-y rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring ${compact ? "h-44" : "h-56 sm:h-64"}`}
            tabIndex={0}
            role="group"
            aria-label={`${label}. ${C.keys}`}
            data-own-keys=""
            data-testid="line-plot"
            onPointerMove={(e) => pick(e.clientX, e.currentTarget)}
            onPointerDown={(e) => pick(e.clientX, e.currentTarget)}
            onPointerLeave={(e) => e.pointerType === "mouse" && setPicked(null)}
            onKeyDown={(e) => {
              const by = { ArrowLeft: -1, ArrowRight: 1, Home: -stops.length, End: stops.length }[e.key];
              if (by === undefined) return;
              e.preventDefault();
              move(by);
            }}
          >
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible" aria-hidden="true">
              {scale.ticks.map((v) => (
                <line key={v} x1={0} x2={100} y1={y(v)} y2={y(v)} stroke={v === 0 ? "var(--border-strong)" : "var(--border)"} strokeWidth={1} vectorEffect="non-scaling-stroke" />
              ))}
              {[...new Set(breaks.map((b) => b.at))].map((b) => (
                <line key={b} x1={x(b)} x2={x(b)} y1={0} y2={100} stroke="var(--chart-reference)" strokeWidth={1} strokeDasharray="2 4" vectorEffect="non-scaling-stroke" />
              ))}
              <line x1={x(at)} x2={x(at)} y1={0} y2={100} stroke="var(--chart-reference)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
              {drawn.map((d) =>
                runsOf(d.shown).map((run) => (
                  <path key={`${d.slot}-${run[0].end}`} d={run.map((p, k) => `${k ? "L" : "M"}${x(timeOf(p)).toFixed(2)} ${y(p.value!).toFixed(2)}`).join(" ")} fill="none" stroke={slotColor(d.slot)} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
                )),
              )}
            </svg>
            {/* A run of one period has no line to draw: a dot holds its place. */}
            {drawn.flatMap((d) =>
              runsOf(d.shown)
                .filter((r) => r.length === 1)
                .map(([p]) => <Dot key={`${d.slot}-${p.end}`} left={x(timeOf(p))} top={y(p.value!)} color={slotColor(d.slot)} small />),
            )}
            {drawn.map((d) => {
              const p = point(d);
              return p && p.value !== null ? <Dot key={d.slot} left={x(timeOf(p))} top={y(p.value)} color={slotColor(d.slot)} /> : null;
            })}
          </div>
          <div className={`relative max-w-32 ${direct ? "max-sm:hidden" : "hidden"}`} aria-hidden="true">
            {/* Holds the column as wide as its longest label. */}
            {ends.map((e) => (
              <span key={e.d.slot} className="block h-0 overflow-hidden truncate pl-4 text-2xs">
                {e.d.label}
              </span>
            ))}
            {ends.map((e, i) => (
              <span key={e.d.slot} className="absolute left-0 flex max-w-full -translate-y-1/2 items-center gap-1 text-2xs text-muted-foreground" style={{ top: `${endAt[i]}%` }}>
                <span className="h-0.5 w-2.5 shrink-0 rounded" style={{ background: slotColor(e.d.slot) }} />
                <span className="truncate">{e.d.label}</span>
              </span>
            ))}
          </div>
          <div className="relative col-start-2 mt-1.5 h-4 text-2xs text-muted-foreground tabular-nums" aria-hidden="true">
            {ticks.map((k, i) => {
              const back = ticks.length - 1 - i;
              const left = x(k.at);
              return (
                <span key={k.label} className={`absolute whitespace-nowrap ${left > 96 ? "-translate-x-full" : left < 4 ? "" : "-translate-x-1/2"} ${back % every ? "hidden" : back % everyPhone ? "max-sm:hidden" : ""}`} style={{ left: `${left}%` }}>
                  {k.label}
                </span>
              );
            })}
          </div>
        </div>
      )}
      <p aria-live="polite" className="sr-only">
        {picked === null ? "" : drawn.map((d) => `${d.label}, ${point(d)?.label ?? ""}: ${value(d, point(d)?.value ?? null)}`).join(". ")}
      </p>

      {pending > 0 && (
        <p role="status" className="mt-2 text-xs text-muted-foreground">
          {fill(t.metrics.segments.more, { n: pending })}
        </p>
      )}
      {(breaks.length > 0 || kpiYears) && (
        <div className="mt-3 max-w-[72ch] space-y-1 text-xs leading-relaxed text-muted-foreground" data-testid="chart-breaks">
          {kpiYears && <p>{C.kpiYears}</p>}
          {breaks.map(({ d, b }) => (
            <p key={`${d.slot}-${b.i}`}>
              <BreakText b={b} name={drawn.length > 1 && !one ? `${d.symbol} ${d.name}` : d.name} at={d.shown.points[b.i]?.label ?? ""} unit={d.line.startsWith("kpi:") ? d.series.unit : "usd"} reports={d.reports} />
            </p>
          ))}
        </div>
      )}

      {!compact && drawn.length > 0 && (
        <>
          <Figures drawn={drawn} stops={stops} days={days} value={value} label={label} />
          {fetchedAt && <SourceNote className="mt-2" source={C.source} asOf={fetchedAt} />}
        </>
      )}
    </div>
  );
}

function Dot({ left, top, color, small = false }: { left: number; top: number; color: string; small?: boolean }) {
  return <span aria-hidden="true" className={`pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 rounded-full ${small ? "size-1.5" : "size-2.5 border-2 border-background"}`} style={{ left: `${left}%`, top: `${top}%`, background: color }} />;
}

/** The figure read out, as the way to its filing. */
function FigureLink({ d, p, text, per, years, mode, own, onFigure }: { d: Drawn; p: SeriesPoint | null; text: string; per: Per; years: Years; mode: Mode; own?: string; onFigure?: (line: LineId, back: number) => void }) {
  const { t } = useI18n();
  const cls = "inline-flex min-h-11 min-w-[4.5rem] items-center justify-end whitespace-nowrap font-medium tabular-nums sm:min-h-6";
  if (!p || p.value === null) return <span className={cls}>—</span>;
  const label = fill(t.metrics.chart.figure, { l: d.label, p: p.label, v: text });
  if (onFigure && d.symbol === own)
    return (
      <button type="button" onClick={() => onFigure(d.line, p.back)} aria-label={label} className={`${cls} underline decoration-border-strong underline-offset-4 hover:decoration-foreground`}>
        {text}
      </button>
    );
  return (
    <Link href={numbersHref(d.symbol, { line: d.line, back: p.back, per, years, mode })} prefetch={false} aria-label={label} className={`${cls} underline decoration-border-strong underline-offset-4 hover:decoration-foreground`}>
      {text}
    </Link>
  );
}

/** Why a line stops: the period two filings give, and what each says. */
export function BreakText({ b, name, at, unit, reports }: { b: Series["breaks"][number]; name: string; at: string; unit: SeriesUnit; reports: Reports }) {
  const { t, lang } = useI18n();
  const C = t.metrics.chart;
  if (b.why === "renamed") return <>{fill(C.renamed, { p: at, from: b.from, to: b.to })}</>;
  const r = reports[b.accn];
  const v = (n: number) => fmtUnit(n, unit, lang);
  return <>{fill(r ? C.restated : C.restatedShort, { l: name, p: at, q: b.period, was: v(b.was), now: v(b.now), f: r?.form ?? "", d: r ? fmtDate(r.filed, lang) : "" })}</>;
}

/** The same figures as a table, newest first: each line's own period where companies close on different dates. */
function Figures({ drawn, stops, days, value, label }: { drawn: Drawn[]; stops: number[]; days: number; value: (d: Drawn, v: number | null) => string; label: string }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <details className="mt-2 text-xs" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="link inline-flex min-h-11 cursor-pointer select-none items-center sm:min-h-8">{t.metrics.chart.table}</summary>
      {open && (
        <DataTable label={label} bleed="none" density="compact" fit className="mt-1">
          <thead>
            <tr>
              <Th pin>{t.metrics.chart.period}</Th>
              {drawn.map((d) => (
                <Th key={d.slot} num>
                  {d.label}
                </Th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[...stops].reverse().map((s) => {
              const row = drawn.map((d) => nearestPoint(d.shown.points, s, days));
              const head = row.find((p) => p)?.label ?? "";
              return (
                <tr key={s}>
                  <RowHeader pin num>
                    {head}
                  </RowHeader>
                  {row.map((p, i) => (
                    <Td key={drawn[i].slot} num>
                      {value(drawn[i], p?.value ?? null)}
                      {p && p.label !== head && <span className="ml-1.5 text-2xs text-muted-foreground">{p.label}</span>}
                    </Td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </DataTable>
      )}
    </details>
  );
}

