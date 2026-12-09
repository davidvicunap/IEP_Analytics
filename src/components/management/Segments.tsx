"use client";

// Segments and regions: the latest 10-K's revenue by segment, region and product line, from the
// filing's own XBRL (lib/segments.ts, /api/sec/segments). No FMP calls.
// - Primary action: see which parts of the business the revenue comes from, and which grow.
// - Hierarchy: the breakdown's table (lines, their years, share and growth), then the sentences
//   that name the largest and the fastest, then what was left out and the filing.
// - Left out: a chart (the table already holds the shares, with a bar each), margins for regions
//   and product lines (filings give operating income by segment only), and any year the 10-K
//   doesn't give (no stitching of older filings that may have cut segments another way).
import { useState } from "react";
import { fill, useI18n } from "@/lib/i18n";
import { fmtBig, fmtDate, fmtFixed } from "@/lib/format";
import type { AxisBreakdown, AxisKind, AxisRow } from "@/lib/segments";
import type { SegmentsPayload } from "@/lib/segmentsData";
import { useResource } from "@/lib/useResource";
import Link from "next/link";
import { IssueNote, Segmented, Skeleton, SourceNote } from "../ui";
import { DataTable, RowHeader, Td, Th, Tr } from "../ui/table";

type Lang = "es" | "en";
const money = (v: number) => (v < 0 ? `−$${fmtBig(-v)}` : `$${fmtBig(v)}`);
const pct = (v: number, lang: Lang, digits = 0, sign = false) => `${fmtFixed(v * 100, lang, digits, sign)}%`;
/** Lines below this share of revenue are too small for a sentence of their own. */
const MATERIAL = 0.05;

/** Compound yearly change from the first year to the last, when both are above zero. */
export function yearly(v: (number | null)[]): number | null {
  const a = v[0];
  const b = v.at(-1);
  if (a == null || b == null || !(a > 0) || !(b > 0) || v.length < 2) return null;
  return (b / a) ** (1 / (v.length - 1)) - 1;
}

/** A line's name: a country in the reader's language, a reconciling item in ours, else the company's own. */
function useName() {
  const { t, lang } = useI18n();
  let regions: Intl.DisplayNames | null = null;
  try {
    regions = new Intl.DisplayNames([lang === "es" ? "es" : "en"], { type: "region" });
  } catch {}
  return (r: Pick<AxisRow, "member" | "label">) => {
    const country = /^country:([A-Z]{2})$/.exec(r.member)?.[1];
    if (country && regions) return regions.of(country) ?? r.label;
    return t.management.segRecon[r.member] ?? r.label;
  };
}

export default function Segments({ symbol }: { symbol: string }) {
  const { t, lang } = useI18n();
  const M = t.management;
  const { state, retry } = useResource<SegmentsPayload>(`/api/sec/segments/${encodeURIComponent(symbol)}`);
  const [pick, setPick] = useState<AxisKind | null>(null);

  const head = (
    <>
      <h2 id="mgmt-seg" className="section-title">
        {M.segTitle}
      </h2>
      <p className="mt-1 max-w-[68ch] text-ui text-muted-foreground">{M.segIntro}</p>
    </>
  );
  if (state.status === "loading") {
    return (
      <section aria-labelledby="mgmt-seg" aria-busy="true">
        {head}
        <p role="status" className="sr-only">
          {M.segLoading}
        </p>
        <Skeleton className="mt-4 h-9 w-64" />
        <Skeleton className="mt-4 h-48" />
      </section>
    );
  }
  if (state.status === "error") {
    return (
      <section aria-labelledby="mgmt-seg" data-testid="segments">
        {head}
        <IssueNote className="mt-4" issue={state.issue} onRetry={retry} />
      </section>
    );
  }
  const { report, url } = state.data;
  const kinds = report?.breakdowns.map((b) => b.kind) ?? [];
  const kind = pick && kinds.includes(pick) ? pick : kinds[0];
  const b = report?.breakdowns.find((x) => x.kind === kind);
  return (
    <section aria-labelledby="mgmt-seg" data-testid="segments">
      {head}
      {!report ? (
        <p className="mt-4 max-w-[68ch] text-body text-muted-foreground">{M.segNo10k}</p>
      ) : !b ? (
        <p className="mt-4 max-w-[68ch] text-body text-muted-foreground">{M.segNone}</p>
      ) : (
        <>
          {kinds.length > 1 && (
            <div className="mt-4">
              <p className="control-label mb-1.5 text-muted-foreground" aria-hidden="true">
                {M.segBy}
              </p>
              <Segmented fill label={M.segBy} value={kind!} onChange={setPick} options={kinds.map((k) => ({ value: k, label: M.segKinds[k] }))} />
            </div>
          )}
          <Breakdown b={b} symbol={state.data.symbol} />
        </>
      )}
      {report && url && (
        <SourceNote
          className="mt-4"
          source={
            <>
              {fill(M.segSource, { form: report.form, d: fmtDate(report.filed, lang) })}.{" "}
              <a href={url} className="link" target="_blank" rel="noreferrer">
                {M.segOpen}
              </a>
              {" · "}
              <Link href="/methodology#segments" className="link">
                {M.segHow}
              </Link>
            </>
          }
          asOf={state.fetchedAt}
        />
      )}
    </section>
  );
}

function Breakdown({ b, symbol }: { b: AxisBreakdown; symbol: string }) {
  const { t, lang } = useI18n();
  const M = t.management;
  const name = useName();
  const last = b.years.length - 1;
  const total = b.total[last];
  const share = (v: number | null) => (v === null || total === null || !(total > 0) ? null : v / total);
  const members = b.rows.filter((r) => !r.reconciling);
  const hasProfit = members.some((r) => r.profit.at(-1) !== null);
  const restShown = b.rest.some((v, i) => v !== null && b.total[i] !== null && Math.abs(v) > 0.005 * Math.abs(b.total[i]!));
  const cell = (v: number | null) => (v === null ? <span className="text-muted-foreground">—</span> : money(v));

  // The largest line, the fastest growing and the one that shrank most, among lines of some size.
  const says: string[] = [];
  const material = members.filter((r) => (share(r.revenue[last]) ?? 0) >= MATERIAL);
  if (members[0] && share(members[0].revenue[last]) !== null) says.push(fill(M.segLargest, { l: name(members[0]), p: pct(share(members[0].revenue[last])!, lang), y: b.years[last] }));
  const growth = material.map((r) => ({ r, g: yearly(r.revenue) })).filter((x): x is { r: AxisRow; g: number } => x.g !== null);
  const fastest = growth.reduce<{ r: AxisRow; g: number } | null>((a, x) => (!a || x.g > a.g ? x : a), null);
  if (fastest && fastest.g > 0 && b.years.length > 1)
    says.push(fill(M.segFastest, { l: name(fastest.r), g: pct(fastest.g, lang), a: b.years[0], b: b.years[last], p: pct(share(fastest.r.revenue[last]) ?? 0, lang) }));
  const worst = growth.reduce<{ r: AxisRow; g: number } | null>((a, x) => (!a || x.g < a.g ? x : a), null);
  if (worst && worst.g < -0.005 && b.years.length > 1) says.push(fill(M.segShrank, { l: name(worst.r), g: pct(-worst.g, lang), a: b.years[0], b: b.years[last] }));

  return (
    <div className="mt-4" data-testid={`segments-${b.kind}`}>
      <DataTable label={fill(M.segTable, { k: M.segKinds[b.kind], s: symbol })} bleed="page" fit>
        <thead>
          <tr>
            <Th pin>{M.segLine}</Th>
            {b.years.map((y) => (
              <Th key={y} num>
                {y}
              </Th>
            ))}
            <Th num>{fill(M.segShare, { y: b.years[last] })}</Th>
            {b.years.length > 1 && <Th num>{fill(M.segChange, { a: b.years[0], b: b.years[last] })}</Th>}
            {hasProfit && <Th num>{fill(M.segMargin, { y: b.years[last] })}</Th>}
          </tr>
        </thead>
        <tbody>
          {b.rows.map((r, i) => {
            const s = share(r.revenue[last]);
            const g = yearly(r.revenue);
            const p = r.profit[last];
            const rev = r.revenue[last];
            return (
              <Tr key={r.member} rule={r.reconciling && !b.rows[i - 1]?.reconciling ? "strong" : undefined} className={r.reconciling ? "text-muted-foreground" : undefined}>
                <RowHeader pin>{name(r)}</RowHeader>
                {r.revenue.map((v, k) => (
                  <Td key={k} num>
                    {cell(v)}
                  </Td>
                ))}
                <Td num>
                  {s === null ? (
                    cell(null)
                  ) : (
                    <span className="inline-flex items-center justify-end gap-2">
                      {!r.reconciling && s > 0 && (
                        <span aria-hidden="true" className="h-1.5 w-12 overflow-hidden rounded-full bg-muted">
                          <span className="block h-full rounded-full" style={{ width: `${Math.min(100, s * 100)}%`, background: "var(--chart-1)" }} />
                        </span>
                      )}
                      {pct(s, lang)}
                    </span>
                  )}
                </Td>
                {b.years.length > 1 && <Td num>{r.reconciling || g === null ? cell(null) : pct(g, lang, 1, true)}</Td>}
                {hasProfit && <Td num>{p === null || rev === null || !(rev > 0) ? cell(null) : pct(p / rev, lang)}</Td>}
              </Tr>
            );
          })}
          {restShown && (
            <Tr className="text-muted-foreground">
              <RowHeader pin>{M.segRest}</RowHeader>
              {b.rest.map((v, k) => (
                <Td key={k} num>
                  {cell(v)}
                </Td>
              ))}
              <Td num>{(() => {
                const s = share(b.rest[last]);
                return s === null ? cell(null) : pct(s, lang);
              })()}</Td>
              {b.years.length > 1 && <Td num>{cell(null)}</Td>}
              {hasProfit && <Td num>{cell(null)}</Td>}
            </Tr>
          )}
          <Tr rule="strong">
            <RowHeader pin>{M.segTotal}</RowHeader>
            {b.total.map((v, k) => (
              <Td key={k} num>
                {cell(v)}
              </Td>
            ))}
            <Td num>{total === null ? cell(null) : "100%"}</Td>
            {b.years.length > 1 && <Td num>{(() => {
              const g = yearly(b.total);
              return g === null ? cell(null) : pct(g, lang, 1, true);
            })()}</Td>}
            {hasProfit && <Td num>{cell(null)}</Td>}
          </Tr>
        </tbody>
      </DataTable>
      {says.length > 0 && (
        <ul className="mt-4 max-w-[68ch] space-y-2 text-body leading-relaxed" data-testid="segments-says">
          {says.map((s) => (
            <li key={s} className="num">
              {s}
            </li>
          ))}
        </ul>
      )}
      {(b.dropped.length > 0 || b.overlap) && (
        <p className="mt-3 max-w-[68ch] text-xs leading-relaxed text-muted-foreground" data-testid="segments-note">
          {b.overlap ? M.segOverlap : fill(M.segDropped, { names: new Intl.ListFormat(lang === "es" ? "es" : "en", { type: "conjunction" }).format(b.dropped) })}
        </p>
      )}
    </div>
  );
}
