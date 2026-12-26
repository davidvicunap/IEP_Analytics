"use client";

import { fill, useI18n } from "@/lib/i18n";
import { fmtBig, fmtDate, fmtNum, fmtPrice } from "@/lib/format";
import { nameOf } from "@/lib/filingDoc";
import type { DocKind } from "@/lib/filingDoc";
import { filingIndexUrl } from "@/lib/filingsShared";
import { IS_MARGIN, earningsRelease, type QuarterMetric, type QuarterRow } from "@/lib/quarterReview";
import { useResource } from "@/lib/useResource";
import type { QuarterPayload } from "@/app/api/sec/quarter/[symbol]/route";
import { useFilings } from "./filingsHooks";
import { ExternalIcon, FileTextIcon } from "./icons";
import { IssueNote, Panel, Skeleton } from "./ui";
import { DataTable, RowHeader, Td, Th } from "./ui/table";

type Lang = "es" | "en";

function fmtValue(k: QuarterMetric, v: number | null, lang: Lang) {
  if (v === null) return "—";
  if (IS_MARGIN.has(k)) return `${fmtNum(v * 100, lang, 1)}%`;
  if (k === "eps") return fmtPrice(v, lang);
  return `${v < 0 ? "−" : ""}$${fmtBig(Math.abs(v))}`;
}

function Delta({ k, v, lang }: { k: QuarterMetric; v: number | null; lang: Lang }) {
  const { t } = useI18n();
  if (v === null) return <span className="text-muted-foreground">—</span>;
  const sign = v > 0 ? "+" : v < 0 ? "−" : "";
  const n = fmtNum(Math.abs(v) * 100, lang, 1);
  return <span className={v > 0 ? "text-up" : v < 0 ? "text-down" : ""}>{IS_MARGIN.has(k) ? fill(t.quarter.pts, { v: `${sign}${n}` }) : `${sign}${n}%`}</span>;
}

/** The latest quarter against the same quarter a year ago and the one before. `onRead` opens its report or press release beside the page. */
export default function QuarterCard({ symbol, onRead }: { symbol: string; onRead: (name: string) => void }) {
  const { t, lang } = useI18n();
  const Q = t.quarter;
  const { state, retry } = useResource<QuarterPayload>(`/api/sec/quarter/${encodeURIComponent(symbol)}`, { shared: true });
  const { state: filings } = useFilings(symbol);
  if (state.status === "loading") return <Skeleton className="h-64 w-full rounded-lg" />;
  if (state.status === "error") {
    // No SEC filings (an ETF, a foreign filer): nothing to review, so no card.
    if (state.issue === "not_found") return null;
    return (
      <Panel bare className="border-t border-line pt-5" title={Q.title}>
        <IssueNote issue={state.issue} onRetry={retry} />
      </Panel>
    );
  }
  const { review: r, cik } = state.data;
  if (!r) return null;
  const release = filings.status === "ok" ? earningsRelease(filings.data.filings, r.end) : null;
  const report = r.filing && (r.filing.form === "10-K" || r.filing.form === "10-Q") ? { form: r.filing.form satisfies DocKind, accn: r.filing.accn } : null;
  const revenue = r.rows.find((x) => x.key === "revenue");
  // A figure the report doesn't give for this quarter would be a row of dashes: left out.
  const rows = r.rows.filter((x) => x.now !== null);
  const cols: { label: string; pick: (x: QuarterRow) => number | null }[] = [];
  if (r.yearAgoLabel) cols.push({ label: fill(Q.cols.vs, { q: r.yearAgoLabel }), pick: (x) => x.vsYearAgo });
  if (r.priorLabel) cols.push({ label: fill(Q.cols.vs, { q: r.priorLabel }), pick: (x) => x.vsPrior });

  return (
    <Panel bare className="border-t border-line pt-5" title={Q.title} description={fill(Q.period, { q: r.label, d: fmtDate(r.end, lang) })} id="quarter">
      {revenue?.vsYearAgo != null && (
        <p className="mb-3 text-sm">
          {fill(Q.headline, { v: `${revenue.vsYearAgo > 0 ? "+" : revenue.vsYearAgo < 0 ? "−" : ""}${fmtNum(Math.abs(revenue.vsYearAgo) * 100, lang, 1)}%` })}
        </p>
      )}
      {/* Phones: numbers never break and headers wrap instead; names wrap only on the narrowest screens. */}
      <DataTable label={`${Q.title}: ${fill(Q.period, { q: r.label, d: fmtDate(r.end, lang) })}`} bleed="none">
        <thead>
          <tr>
            <Th>{Q.cols.metric}</Th>
            <Th num>{Q.cols.now}</Th>
            {cols.map((c) => (
              <Th key={c.label} num className="whitespace-normal sm:whitespace-nowrap">{c.label}</Th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((x) => (
            <tr key={x.key}>
              <RowHeader className="font-normal min-[360px]:whitespace-nowrap">{Q.metrics[x.key]}</RowHeader>
              <Td num className="font-medium">{fmtValue(x.key, x.now, lang)}</Td>
              {cols.map((c) => (
                <Td key={c.label} num>
                  <Delta k={x.key} v={c.pick(x)} lang={lang} />
                </Td>
              ))}
            </tr>
          ))}
        </tbody>
      </DataTable>
      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-ui">
        {report && (
          <button type="button" onClick={() => onRead(`${report.form}_${report.accn}`)} className="link inline-flex min-h-11 items-center gap-1 sm:min-h-8">
            <FileTextIcon size={13} />
            {fill(Q.readReport, { f: report.form })}
          </button>
        )}
        {release && (
          <button type="button" onClick={() => onRead(nameOf(release))} className="link inline-flex min-h-11 items-center gap-1 sm:min-h-8">
            <FileTextIcon size={13} />
            {Q.release} ({fmtDate(release.filed, lang)})
          </button>
        )}
        {r.filing && (
          <a href={filingIndexUrl(cik, r.filing.accn)} target="_blank" rel="noopener noreferrer" className="link inline-flex min-h-11 items-center gap-1 sm:min-h-8">
            {fill(Q.report, { f: r.filing.form ?? "SEC" })}
            <ExternalIcon size={13} />
          </a>
        )}
      </div>
      <p className="mt-2 text-xs text-muted-foreground leading-relaxed">{Q.note}</p>
    </Panel>
  );
}
