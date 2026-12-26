"use client";

// The lines of a chart, read from the same three answers the tables read: the statements, the
// segments of every past report and the figures in their text. Five fixed places, because that is
// the most a chart holds and a hook can't run a changing number of times.
import { useMemo } from "react";
import type { KpisPayload } from "@/lib/companyKpisData";
import type { FinancialsPayload } from "@/lib/financials";
import type { Mode } from "@/lib/financialsView";
import { useI18n } from "@/lib/i18n";
import { isKpi, isMetric, isSegment, kpiLine, metricLine, segmentLine, usable, type LineId, type Per, type Series } from "@/lib/metricSeries";
import type { Resource, ViewIssue } from "@/lib/resource";
import type { SegmentHistoryPayload } from "@/lib/segmentsData";
import { useResource } from "@/lib/useResource";

/** A first visit to a company reads its past reports in passes of a few seconds: ask again until they're in. */
const PASSES = { again: (d: { pending: number }) => d.pending > 0, maxPasses: 24, againMs: 1500, shared: true };

export const useSegmentHistory = (symbol: string | null) =>
  useResource<SegmentHistoryPayload>(symbol && `/api/sec/segments/${encodeURIComponent(symbol)}/history`, PASSES);
export const useCompanyKpis = (symbol: string | null) => useResource<KpisPayload>(symbol && `/api/sec/company-kpis/${encodeURIComponent(symbol)}`, PASSES);

export type Reports = Record<string, { form: string; filed: string; end: string }>;
export type ChartLine = { symbol: string; line: LineId; slot: number };

export type LineState = ChartLine & { name: string } & (
    | { status: "loading" }
    | { status: "error"; issue: ViewIssue; retry: () => void }
    /** `none`: the company has no such line. `byQuarter`: it needs a full year. */
    | { status: "missing"; why: "none" | "byQuarter" }
    | { status: "ok"; series: Series; reports: Reports; fetchedAt: string; pending: number }
  );

/** A line's name without the words that explain it in a table: "ROIC", not "ROIC (return on…)". */
export const shortName = (s: string) => s.replace(/ \([^)]*\)$/, "");

/** An address's own words for a line, until the report's name for it is in: "IntelligentCloudMember", "azure-revenue". */
export function spoken(line: LineId): string {
  const words = line.slice(line.indexOf(":") + 1).replace(/^country:/, "").replace(/Member$/, "").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/-/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** What each kind of line is called, in the reader's language where we can say it. */
export function useLineNames() {
  const { t, lang } = useI18n();
  return useMemo(() => {
    let regions: Intl.DisplayNames | null = null;
    try {
      regions = new Intl.DisplayNames([lang === "es" ? "es" : "en"], { type: "region" });
    } catch {}
    return {
      metric: (k: string) => (t.fin.lines as Record<string, string>)[k] ?? t.ratios.names[k] ?? k,
      /** A country in the reader's language, a reconciling item in ours, else the company's own words. */
      segment: (l: { member: string; label: string; item: boolean }) => {
        const country = /^country:([A-Z]{2})$/.exec(l.member)?.[1];
        return (country && regions?.of(country)) || (l.item && t.metrics.segments.recon[l.member]) || l.label;
      },
      kpi: (l: { label: string; measure: "growth" | "amount" }) => (l.measure === "growth" ? t.metrics.kpis.growth : t.metrics.kpis.amount).replace("{l}", l.label),
    };
  }, [t, lang]);
}

const own = <T extends { symbol: string }>(r: Resource<T>, symbol: string) => (r.status === "ok" && r.data.symbol === symbol ? r : null);

function useLine(ref: ChartLine | null, per: Per, mode: Mode): LineState | null {
  const names = useLineNames();
  const kind = !ref ? null : isMetric(ref.line) ? "metric" : isSegment(ref.line) ? "segment" : "kpi";
  const symbol = ref?.symbol ?? "";
  const line = ref?.line ?? null;
  const slot = ref?.slot ?? 0;
  const { state: finState, retry: finRetry } = useResource<FinancialsPayload>(kind === "metric" || kind === "segment" ? `/api/sec/financials/${encodeURIComponent(symbol)}` : null, { shared: true });
  const { state: segState, retry: segRetry } = useSegmentHistory(kind === "segment" ? symbol : null);
  const { state: kpiState, retry: kpiRetry } = useCompanyKpis(kind === "kpi" ? symbol : null);
  return useMemo((): LineState | null => {
    if (!line) return null;
    const [state, retry] = kind === "metric" ? [finState, finRetry] : kind === "segment" ? [segState, segRetry] : [kpiState, kpiRetry];
    const plain = isMetric(line) ? shortName(names.metric(line)) : spoken(line);
    const base = { symbol, line, slot, name: plain };
    if (state.status === "error") return { ...base, status: "error", issue: state.issue, retry };
    if (isMetric(line)) {
      const d = own(finState, symbol);
      if (!d) return { ...base, status: "loading" };
      if (!usable(line, d.data.type, per)) return { ...base, status: "missing", why: usable(line, d.data.type, "annual") ? "byQuarter" : "none" };
      const series = metricLine(d.data, line, per, mode);
      if (!series.points.some((p) => p.value !== null)) return { ...base, status: "missing", why: "none" };
      const reports: Reports = {};
      for (const p of [...d.data.annual.periods, ...d.data.quarterly.periods]) if (p.accn && p.form && p.filed) reports[p.accn] = { form: p.form, filed: p.filed, end: p.end };
      return { ...base, status: "ok", series, reports, fetchedAt: d.fetchedAt, pending: 0 };
    }
    if (isSegment(line)) {
      const d = own(segState, symbol);
      // Its share of revenue needs the statements too.
      if (!d || (mode === "common" && finState.status === "loading")) return { ...base, status: "loading" };
      const l = d.data.lines.find((x) => x.id === line);
      const series = segmentLine(symbol, d.data, line, per, mode, own(finState, symbol)?.data);
      if (!l || !series) return d.data.pending > 0 ? { ...base, status: "loading" } : { ...base, status: "missing", why: "none" };
      return { ...base, name: names.segment(l), status: "ok", series, reports: d.data.reports, fetchedAt: d.fetchedAt, pending: d.data.pending };
    }
    const d = own(kpiState, symbol);
    if (!d || !isKpi(line)) return { ...base, status: "loading" };
    const l = d.data.lines.find((x) => x.id === line);
    const series = kpiLine(symbol, d.data, line, per);
    if (!l || !series) return d.data.pending > 0 ? { ...base, status: "loading" } : { ...base, status: "missing", why: "none" };
    return { ...base, name: names.kpi(l), status: "ok", series, reports: d.data.reports, fetchedAt: d.fetchedAt, pending: d.data.pending };
  }, [symbol, line, slot, kind, finState, finRetry, segState, segRetry, kpiState, kpiRetry, per, mode, names]);
}

/** Up to five lines, in the order given. */
export function useLines(refs: readonly ChartLine[], per: Per, mode: Mode): LineState[] {
  const a = useLine(refs[0] ?? null, per, mode);
  const b = useLine(refs[1] ?? null, per, mode);
  const c = useLine(refs[2] ?? null, per, mode);
  const d = useLine(refs[3] ?? null, per, mode);
  const e = useLine(refs[4] ?? null, per, mode);
  return useMemo(() => [a, b, c, d, e].filter((x): x is LineState => x !== null), [a, b, c, d, e]);
}
