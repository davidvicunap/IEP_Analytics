"use client";

// Management report card: what management did with ten years of cash, and how well the money
// kept in the business has paid. All from the 10-Ks the statements already read: no request of
// its own, no FMP call; the maths is quant/capital.ts.
// - Primary action: see where ten years of operating cash went.
// - Hierarchy: the bars (1st), the sentences that add the years up (2nd), the three efficiency
//   measures (3rd); the figures by year sit behind a disclosure.
// - Left out: grades or letter scores (each measure is told with its years, not judged), peer
//   comparisons, and any figure the filings don't give (said as such, never drawn as a zero).
import Link from "next/link";
import { useMemo, useState } from "react";
import { fill, useI18n } from "@/lib/i18n";
import { fmtBig, fmtFixed, fmtNum } from "@/lib/format";
import { axisTicks, managementSummary, RETURN_SPAN, type ManagementSummary } from "@/lib/management";
import { MIN_YEARS, USES, type CapitalYear, type CashUses, type Use } from "@/lib/quant/capital";
import { useFinancials } from "../financialsHooks";
import Promises from "./Promises";
import { IssueNote, Skeleton, SourceNote } from "../ui";
import { ChartFrame } from "../ui/chart";
import { Stat, StatList } from "../ui/stat";
import { DataTable, RowHeader, Td, Th } from "../ui/table";

type Lang = "es" | "en";

const COLOR: Record<Use, string> = {
  capex: "var(--series-1)",
  acquisitions: "var(--series-2)",
  dividends: "var(--series-3)",
  buybacks: "var(--series-4)",
};

const money = (v: number) => (v < 0 ? `−$${fmtBig(-v)}` : `$${fmtBig(v)}`);
const pct = (v: number, lang: Lang, digits = 0, sign = false) => `${fmtFixed(v * 100, lang, digits, sign)}%`;

export default function ManagementCard({ symbol, onSegments }: { symbol: string; onSegments: () => void }) {
  const { t } = useI18n();
  return (
    <div className="space-y-12">
      <CashAndEfficiency symbol={symbol} />
      <p className="max-w-[68ch] text-ui text-muted-foreground">
        {t.management.segMoved}{" "}
        <button type="button" onClick={onSegments} className="link inline-flex min-h-11 items-center sm:min-h-0">
          {t.management.segOpen}
        </button>
      </p>
      <Promises symbol={symbol} />
    </div>
  );
}

function CashAndEfficiency({ symbol }: { symbol: string }) {
  const { t } = useI18n();
  const M = t.management;
  const { state, retry } = useFinancials(symbol);
  const summary = useMemo(() => (state.status === "ok" ? managementSummary(state.data.annual) : null), [state]);

  if (state.status === "loading") {
    return (
      <div className="space-y-4" aria-busy="true">
        <p role="status" className="sr-only">
          {M.loading}
        </p>
        <Skeleton className="h-6 w-48" />
        <Skeleton className="h-4 w-full max-w-[60ch]" />
        <Skeleton className="h-64" />
        <Skeleton className="h-24 max-w-[68ch]" />
      </div>
    );
  }
  if (state.status === "error") return <IssueNote issue={state.issue} onRetry={retry} />;

  const source = (
    <SourceNote
      source={
        <>
          {M.source}.{" "}
          <Link href="/methodology#management" className="link">
            {M.how}
          </Link>
        </>
      }
      asOf={state.fetchedAt}
    />
  );
  if (!summary || summary.cash.length < MIN_YEARS) {
    return (
      <div className="space-y-4" data-testid="management">
        <p className="max-w-[68ch] text-body text-muted-foreground">{M.noHistory}</p>
        {source}
      </div>
    );
  }
  return (
    <div className="space-y-12" data-testid="management">
      <CashUsed summary={summary} symbol={symbol} />
      <Efficiency summary={summary} />
      {source}
    </div>
  );
}

// ---- Where the cash went -------------------------------------------------------------------

function CashUsed({ summary, symbol }: { summary: ManagementSummary; symbol: string }) {
  const { t, lang } = useI18n();
  const M = t.management;
  const years = summary.years;
  const says = sentences(summary, M, lang);
  return (
    <section aria-labelledby="mgmt-cash">
      <h2 id="mgmt-cash" className="section-title">
        {M.cashTitle}
      </h2>
      <p className="mt-1 max-w-[68ch] text-ui text-muted-foreground">{M.cashIntro}</p>
      <ChartFrame
        className="mt-4"
        legend={[
          ...USES.filter((u) => !summary.untagged.includes(u)).map((u) => ({ label: M.uses[u], mark: "bar" as const, color: COLOR[u] })),
          { label: M.ocf, mark: "line" as const, color: "var(--chart-reference)" },
        ]}
        tableLabel={M.table}
        table={() => <YearTable years={years} symbol={symbol} />}
      >
        <CashChart years={years} />
      </ChartFrame>

      <h3 className="mt-8 text-sm font-semibold">{M.saysTitle}</h3>
      <ul className="mt-3 max-w-[68ch] divide-y divide-line border-y border-line" data-testid="management-says">
        {says.map((s, i) => (
          <li key={i} className="num py-3 text-body leading-relaxed">
            {s}
          </li>
        ))}
      </ul>
    </section>
  );
}

type MDict = ReturnType<typeof useI18n>["t"]["management"];

/** The years added up in plain sentences, each with its years and amounts. */
export function sentences(s: ManagementSummary, M: MDict, lang: Lang): string[] {
  const out: string[] = [];
  if (s.uses.ok) out.push(...cashSentences(s, s.uses.value, M, lang));
  else {
    // Too few years never gets here; what's left is a total that isn't above zero (a bank).
    const cash = s.cash;
    const total = cash.reduce((a, y) => a + y.operatingCashFlow!, 0);
    out.push(fill(M.negativeOcf, { a: money(total), from: cash[0].label, to: cash.at(-1)!.label }));
  }
  if (s.roiic.ok) {
    const r = s.roiic.value;
    const d = r.nopatTo - r.nopatFrom;
    out.push(
      fill(d >= 0 ? M.roiicUp : M.roiicDown, {
        d: money(Math.abs(d)),
        from: r.from,
        to: r.to,
        r: money(r.reinvested),
        c: `$${fmtNum(r.value, lang, 2)}`,
      }),
    );
  }
  if (s.shares.ok && s.sharesWindow) {
    const v = s.shares.value.value;
    const w = s.sharesWindow;
    out.push(fill(Math.abs(v) < 0.005 ? M.sharesFlat : v < 0 ? M.sharesDown : M.sharesUp, { p: pct(Math.abs(v), lang, 1), from: w.from, to: w.to }));
  }
  if (s.stockPay.ok && s.stockPayWindow) {
    const w = s.stockPayWindow;
    const b = s.buybacksToStockPay;
    out.push(
      b !== null && b > 0
        ? fill(M.stockPayBuybacks, { p: pct(s.stockPay.value.value, lang), from: w.from, to: w.to, x: fmtNum(b, lang, 1) })
        : fill(M.stockPay, { p: pct(s.stockPay.value.value, lang), from: w.from, to: w.to }),
    );
  }
  return out;
}

/** Years as runs: "FY2017–FY2021", or "FY2017, FY2019" when they aren't consecutive. */
function yearRuns(labels: string[], years: CapitalYear[], lang: Lang): string {
  const at = labels.map((l) => years.findIndex((y) => y.label === l));
  const runs: string[] = [];
  for (let i = 0; i < at.length; ) {
    let j = i;
    while (j + 1 < at.length && at[j + 1] === at[j] + 1) j++;
    runs.push(j === i ? labels[i] : `${labels[i]}–${labels[j]}`);
    i = j + 1;
  }
  return new Intl.ListFormat(lang === "es" ? "es" : "en", { type: "conjunction" }).format(runs);
}

/** Where the cash went, as a share of operating cash flow, with what's left and the borrowing. */
function cashSentences(s: ManagementSummary, u: CashUses, M: MDict, lang: Lang): string[] {
  const out = [fill(M.total, { from: u.from, to: u.to, ocf: money(u.ocf) })];
  const list = (xs: string[]) => new Intl.ListFormat(lang === "es" ? "es" : "en", { type: "conjunction" }).format(xs);
  const shown = USES.filter((k) => !s.untagged.includes(k));
  if (shown.length) out.push(fill(M.split, { parts: list(shown.map((k) => fill(M.splitPart[k], { p: pct(u.shares[k], lang) }))) }));
  if (s.untagged.length) {
    const names = list(s.untagged.map((k) => M.uses[k].toLocaleLowerCase(lang)));
    out.push(fill(s.untagged.length === 1 ? M.untaggedOne : M.untaggedMany, { names }));
  }
  if (s.capexGaps.length && !s.untagged.includes("capex")) out.push(fill(M.capexGaps, { years: yearRuns(s.capexGaps, s.cash, lang) }));
  const debt = u.netDebt;
  if (!s.debtTagged) out.push(M.debtNone);
  else out.push(Math.abs(debt) < 0.01 * u.ocf ? M.debtFlat : fill(debt > 0 ? M.debtUp : M.debtDown, { a: money(Math.abs(debt)) }));
  if (Math.abs(u.kept) >= 0.01 * u.ocf) out.push(fill(u.kept > 0 ? M.keptUp : M.keptDown, { a: money(Math.abs(u.kept)) }));
  return out;
}

/**
 * Ten stacked bars, one a year: capital spending at the base, then acquisitions, dividends and
 * buybacks; a line across each bar marks that year's operating cash flow, so a bar above its line
 * spent more than the year brought in. One axis, in dollars. Hover, tap or the arrow keys pick a
 * year; the line above the chart reads it out.
 */
function CashChart({ years }: { years: CapitalYear[] }) {
  const { t, lang } = useI18n();
  const M = t.management;
  const [sel, setSel] = useState(years.length - 1);
  const pos = (v: number | null) => Math.max(0, v ?? 0);
  const tops = years.map((y) => USES.reduce((s, u) => s + pos(y[u]), 0));
  const ocfs = years.map((y) => y.operatingCashFlow).filter((v): v is number => v !== null);
  const ticks = axisTicks(Math.min(0, ...ocfs), Math.max(0, ...tops, ...ocfs));
  const d0 = ticks[0];
  const d1 = ticks.at(-1)!;
  const y = (v: number) => ((v - d0) / (d1 - d0 || 1)) * 100;
  const zero = y(0);
  const pick = (clientX: number, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    setSel(Math.min(years.length - 1, Math.max(0, Math.floor(((clientX - r.left) / r.width) * years.length))));
  };

  const cur = years[sel];
  const named = USES.filter((u) => cur[u] !== null);
  const parts = USES.map((u, i) => {
    const k = i === 0 ? M.uses[u] : M.uses[u].toLocaleLowerCase(lang);
    return fill(M.readoutPart, { k, v: cur[u] === null ? M.notTagged : money(cur[u]!) });
  }).join(", ");
  const readout =
    cur.operatingCashFlow === null && !named.length
      ? fill(M.readoutNone, { y: cur.label })
      : cur.operatingCashFlow === null
        ? fill(M.readoutNoOcf, { y: cur.label, parts })
        : fill(M.readout, { y: cur.label, ocf: money(cur.operatingCashFlow), parts });

  return (
    <>
      <p aria-live="polite" className="num min-h-10 max-w-[68ch] text-ui" data-testid="management-readout">
        {readout}
      </p>
      <div className="mt-2 grid grid-cols-[auto_1fr] gap-x-2">
        <div className="relative h-56 w-12 sm:h-64" aria-hidden="true">
          {ticks.map((v) => (
            <span key={v} className="num absolute right-0 translate-y-1/2 text-2xs text-muted-foreground" style={{ bottom: `${y(v)}%` }}>
              {money(v)}
            </span>
          ))}
        </div>
        <div
          className="relative flex h-56 cursor-crosshair touch-pan-y rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-64"
          tabIndex={0}
          role="group"
          aria-label={M.chartLabel}
          data-own-keys=""
          data-testid="management-chart"
          onPointerMove={(e) => pick(e.clientX, e.currentTarget)}
          onPointerDown={(e) => pick(e.clientX, e.currentTarget)}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
              e.preventDefault();
              setSel((i) => Math.min(years.length - 1, Math.max(0, i + (e.key === "ArrowRight" ? 1 : -1))));
            } else if (e.key === "Home" || e.key === "End") {
              e.preventDefault();
              setSel(e.key === "Home" ? 0 : years.length - 1);
            }
          }}
        >
          {ticks.map((v) => (
            <span key={v} aria-hidden="true" className={`absolute inset-x-0 border-t ${v === 0 ? "border-line-strong" : "border-line"}`} style={{ bottom: `${y(v)}%` }} />
          ))}
          {years.map((yr, i) => {
            let base = 0;
            const segs = USES.flatMap((u) => {
              const v = pos(yr[u]);
              if (!v) return [];
              const seg = { u, from: base, to: base + v };
              base += v;
              return [seg];
            });
            return (
              <div key={yr.label} aria-hidden="true" className={`relative h-full flex-1 ${i === sel ? "bg-muted" : ""}`}>
                {segs.map((s, k) => (
                  <span
                    key={s.u}
                    className={`absolute left-1/2 w-3/5 max-w-7 -translate-x-1/2 ${k === segs.length - 1 ? "rounded-t" : ""}`}
                    style={{
                      background: COLOR[s.u],
                      // A 2 px gap of the page between stacked parts.
                      bottom: k === 0 ? `${y(s.from)}%` : `calc(${y(s.from)}% + 2px)`,
                      height: k === 0 ? `${y(s.to) - y(s.from)}%` : `max(0px, calc(${y(s.to) - y(s.from)}% - 2px))`,
                    }}
                  />
                ))}
                {yr.operatingCashFlow !== null && (
                  <span
                    className="absolute left-1/2 h-0.5 w-4/5 max-w-10 -translate-x-1/2 translate-y-1/2 rounded-full"
                    style={{ bottom: `${y(yr.operatingCashFlow)}%`, background: "var(--chart-reference)", outline: "2px solid var(--background)" }}
                  />
                )}
              </div>
            );
          })}
          <span aria-hidden="true" className="absolute inset-x-0 border-t border-line-strong" style={{ bottom: `${zero}%` }} />
        </div>
        <div />
        <div className="relative mt-1 h-5 text-2xs text-muted-foreground" aria-hidden="true">
          {years.map((yr, i) => (
            // Centred under its bar; on phones every other year, counted back from the latest.
            <span
              key={yr.label}
              className={`num absolute -translate-x-1/2 whitespace-nowrap ${(years.length - 1 - i) % 2 === 1 ? "max-sm:hidden" : ""} ${i === sel ? "text-fg" : ""}`}
              style={{ left: `${((i + 0.5) / years.length) * 100}%` }}
            >
              <span className="max-sm:hidden">{yr.label}</span>
              <span className="sm:hidden">{yr.label.replace(/^FY\d{2}(\d{2})$/, "FY$1")}</span>
            </span>
          ))}
        </div>
      </div>
    </>
  );
}

function YearTable({ years, symbol }: { years: CapitalYear[]; symbol: string }) {
  const { t } = useI18n();
  const M = t.management;
  const cell = (v: number | null) => (v === null ? <span className="text-muted-foreground">—</span> : money(v));
  return (
    <DataTable label={`${M.cashTitle}, ${symbol}`} bleed="page" fit>
      <thead>
        <tr>
          <Th pin>{M.year}</Th>
          <Th num>{M.ocf}</Th>
          {USES.map((u) => (
            <Th key={u} num>
              {M.uses[u]}
            </Th>
          ))}
          <Th num>{M.netDebt}</Th>
        </tr>
      </thead>
      <tbody>
        {[...years].reverse().map((y) => (
          <tr key={y.label}>
            <RowHeader pin>{y.label}</RowHeader>
            <Td num>{cell(y.operatingCashFlow)}</Td>
            {USES.map((u) => (
              <Td key={u} num>
                {cell(y[u])}
              </Td>
            ))}
            <Td num>{y.debtIssued === null && y.debtRepaid === null ? cell(null) : money((y.debtIssued ?? 0) - (y.debtRepaid ?? 0))}</Td>
          </tr>
        ))}
      </tbody>
    </DataTable>
  );
}

// ---- Capital efficiency --------------------------------------------------------------------

function Efficiency({ summary: s }: { summary: ManagementSummary }) {
  const { t, lang } = useI18n();
  const M = t.management;
  const why = (k: keyof MDict["why"]) => fill(M.why[k], { n: String(RETURN_SPAN + 1) });
  return (
    <section aria-labelledby="mgmt-eff">
      <h2 id="mgmt-eff" className="section-title">
        {M.effTitle}
      </h2>
      <p className="mt-1 max-w-[68ch] text-ui text-muted-foreground">{M.effIntro}</p>
      <StatList className="mt-4 grid-cols-1 gap-x-10 sm:grid-cols-3" data-testid="management-efficiency">
        <Stat
          className="border-t border-line py-4"
          label={M.roiic}
          value={s.roiic.ok ? pct(s.roiic.value.value, lang) : null}
          meta={s.roiic.ok ? fill(M.roiicMeta, { from: s.roiic.value.from, to: s.roiic.value.to }) : why(s.roiicWhy ?? "missing")}
        />
        <Stat
          className="border-t border-line py-4"
          label={M.shares}
          value={s.shares.ok ? pct(s.shares.value.value, lang, 1, true) : null}
          meta={s.shares.ok && s.sharesWindow ? fill(M.sharesMeta, { ...s.sharesWindow }) : why("noShares")}
        />
        <Stat
          className="border-t border-line py-4"
          label={M.stockPayLabel}
          value={s.stockPay.ok ? pct(s.stockPay.value.value, lang) : null}
          meta={s.stockPay.ok && s.stockPayWindow ? fill(M.stockPayMeta, { ...s.stockPayWindow }) : why(s.stockPayWhy ?? "missing")}
        />
      </StatList>
    </section>
  );
}
