"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { fill, useI18n } from "@/lib/i18n";
import { BENCHMARKS, closeOn, flowsOf, groupWeights, summarize, topSlices, type Summary, type Weight } from "@/lib/dashboard";
import { fmtDate, fmtNum, titleCase } from "@/lib/format";
import { fmtMoney } from "@/lib/money";
import { sameMoneyIn } from "@/lib/quant/benchmark";
import type { Lot, Trade } from "@/lib/trades";
import type { DataSource, PriceHistory, Quote } from "@/lib/types";
import { useResource } from "@/lib/useResource";
import { signedPct } from "../research/ResearchPanel";
import { ChartFrame } from "../ui/chart";
import { Stat, StatList } from "../ui/stat";
import { DataTable, RowHeader, Td, Th } from "../ui/table";
import { IssueNote, Segmented, Skeleton, SourceNote } from "../ui";

type Lang = "es" | "en";
const signedUsd = (v: number, lang: Lang) => `${v > 0 ? "+" : ""}${fmtMoney(v, "USD", lang)}`;
const toneOf = (v: number) => (v > 0 ? "up" : v < 0 ? "down" : undefined);
/** A headline figure, a step smaller on phones so two fit side by side. */
const FIGURE = "text-xl leading-none sm:text-2xl sm:leading-none";
/** Five named slices and the rest as one: the categorical series run to six. */
const SLICES = 6;

/**
 * What you hold, in four figures and one bar: its value and the day's move, your result since
 * the first trade, and the same money in SPY and QQQ (the Long & Nickels comparison,
 * quant/benchmark), then where the money is, by position or by the SEC's industry. Shown above
 * your companies once you hold something; the figures come from the list's own quotes.
 */
export default function PortfolioSummary({
  lots,
  trades,
  oversold,
  quoteOf,
  industryOf,
  loading,
  source,
  asOf,
  today,
}: {
  lots: Lot[];
  trades: Trade[];
  oversold: boolean;
  quoteOf: (symbol: string) => Quote | null;
  /** The SEC's industry; undefined while it's being read. */
  industryOf: (symbol: string) => string | null | undefined;
  loading: boolean;
  source: DataSource | null;
  asOf?: string;
  today: string;
}) {
  const { t, lang } = useI18n();
  const S = t.hub.summary;
  const s = useMemo(
    () =>
      summarize({
        lots,
        trades,
        oversold,
        today,
        price: (x) => {
          const q = quoteOf(x);
          return q ? { price: q.price, change: q.change } : null;
        },
      }),
    [lots, trades, oversold, today, quoteOf],
  );
  const flows = useMemo(() => flowsOf(trades), [trades]);

  if (loading)
    return (
      // The same blocks as the summary, so the list under it doesn't move when prices arrive.
      <div className="mt-3" aria-busy="true" data-testid="portfolio-loading">
        <p role="status" className="sr-only">{t.ux.loading}</p>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))] gap-x-6 gap-y-5 sm:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i}>
              <Skeleton className="h-5 w-24" />
              <Skeleton className="mt-1 h-6 w-28" />
              <Skeleton className="mt-1.5 h-4.5 w-20" />
            </div>
          ))}
        </div>
        <Skeleton className="mt-6 h-5 w-32" />
        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <Skeleton className="h-5 w-64 max-w-full" />
          <Skeleton className="h-11 w-44 sm:h-9" />
        </div>
        <Skeleton className="mt-3 h-3 w-full" />
        <Skeleton className="mt-2 h-4 w-3/4" />
        <Skeleton className="mt-2 h-11 w-32 sm:h-8" />
        <Skeleton className="mt-2 h-11 w-72 max-w-full sm:mt-3 sm:h-6" />
        <Skeleton className="mt-3 h-9 w-full max-w-[80ch]" />
        <Skeleton className="mt-1 h-11 w-28 sm:h-7" />
      </div>
    );

  const sourceName = source === "DEMO" ? t.data.demoSource : "Financial Modeling Prep";
  return (
    <section id="portfolio-summary" aria-labelledby="hub-portfolio" className="mt-3 scroll-mt-20" data-testid="portfolio">
      <h3 id="hub-portfolio" className="sr-only">
        {S.title}
      </h3>
      <StatList className="grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))] gap-x-6 gap-y-5 sm:grid-cols-4">
        <Stat
          label={S.value}
          value={<span className={FIGURE} data-testid="portfolio-value">{fmtMoney(s.value, "USD", lang)}</span>}
          change={s.day ? fill(S.today, { c: `${signedUsd(s.day.change, lang)} (${signedPct(s.day.pct, lang)})` }) : undefined}
          tone={s.day ? toneOf(s.day.change) : undefined}
          meta={s.unpriced.length > 0 ? fill(t.portfolio.unpriced, { n: s.unpriced.length }) : undefined}
        />
        <Stat
          label={S.since}
          value={s.result ? <span className={FIGURE} data-testid="portfolio-result">{signedUsd(s.result.result, lang)}</span> : null}
          meta={
            s.result ? (
              <>
                <span className={toneClass(s.result.result)}>{signedPct(s.result.ret, lang)}</span>
                {s.since && ` · ${fill(S.sinceMeta, { d: fmtDate(s.since, lang) })}`}
              </>
            ) : oversold ? (
              S.noResult.oversold
            ) : (
              S.noResult.unpriced
            )
          }
        />
        {BENCHMARKS.map((b) => (
          <BenchStat key={b} symbol={b} flows={flows} quote={quoteOf(b)} mine={s.result?.ret ?? null} />
        ))}
      </StatList>
      {s.positions.length > 0 && <Allocation s={s} industryOf={industryOf} />}
      {s.positions.length > 0 && (
        <p className="mt-2 text-sm sm:mt-3">
          <Link href="/portfolio" className="link inline-flex min-h-11 items-center sm:min-h-6" data-testid="risk-link">
            {S.risk}
          </Link>
        </p>
      )}
      <SourceNote
        className="mt-3"
        source={fill(S.sources, { q: sourceName })}
        asOf={asOf}
        how={S.how.map((line, i) => (
          <p key={i}>{line}</p>
        ))}
      />
    </section>
  );
}

const toneClass = (v: number) => (v > 0 ? "text-up" : v < 0 ? "text-down" : undefined);

/** The same money in a fund: its daily closes (the price store, shared with the price chart) and its price now. */
function BenchStat({ symbol, flows, quote, mine }: { symbol: string; flows: ReturnType<typeof flowsOf>; quote: Quote | null; mine: number | null }) {
  const { t, lang } = useI18n();
  const S = t.hub.summary;
  const { state, retry } = useResource<PriceHistory>(`/api/history/${symbol}`, { shared: true });
  const label = fill(S.bench, { b: symbol });
  if (state.status === "loading")
    return (
      // The same line boxes as the figures that replace it, so nothing under it moves.
      <Stat label={label} value={<Skeleton className="h-6 w-28" />} meta={<Skeleton className="inline-block h-3 w-24 align-middle" />} />
    );
  if (state.status === "error")
    return (
      <Stat label={label} value={null}>
        <IssueNote issue={state.issue} onRetry={retry} className="mt-1.5 text-xs" />
      </Stat>
    );
  const days = state.data.days;
  const last = days.at(-1);
  const now = quote?.price ?? last?.close ?? null;
  if (now === null) return <Stat label={label} value={null} meta={fill(S.benchFail.noPrice, { b: symbol })} />;
  const r = sameMoneyIn(flows, closeOn(days), now);
  if (!r.ok) {
    const why = r.reason === "missing_price" || r.reason === "overdrawn" ? S.benchFail[r.reason] : S.benchFail.other;
    return <Stat label={label} value={null} meta={fill(why, { b: symbol })} />;
  }
  const v = r.value;
  const rest = [mine !== null ? fill(S.benchMeta, { p: signedPct(mine, lang) }) : null, !quote && last ? fill(S.atClose, { b: symbol, d: fmtDate(last.time, lang) }) : null].filter(Boolean);
  return (
    <Stat
      label={label}
      value={<span className={FIGURE} data-testid={`bench-${symbol}`}>{signedUsd(v.result, lang)}</span>}
      meta={
        <>
          <span className={toneClass(v.result)}>{signedPct(v.ret, lang)}</span>
          {rest.map((x) => ` · ${x}`)}
        </>
      }
    />
  );
}

/** One bar split by position or by industry, with each slice named and weighed beside it. */
function Allocation({ s, industryOf }: { s: Summary; industryOf: (symbol: string) => string | null | undefined }) {
  const { t, lang } = useI18n();
  const S = t.hub.summary;
  const [by, setBy] = useState<"position" | "industry">("position");
  const industriesKnown = s.positions.every((p) => industryOf(p.key) !== undefined);
  const groups: Weight[] = by === "position" ? s.positions : groupWeights(s.positions, (x) => industryOf(x) ?? null);
  const slices = topSlices(groups, SLICES);
  const nameOf = (key: string | null) =>
    key === null ? fill(S.other, { n: groups.length - (SLICES - 1) }) : by === "industry" ? (key === "" ? S.unknownIndustry : titleCase(key)) : key;
  const colorOf = (key: string | null, i: number) => (key === null || (by === "industry" && key === "") ? "var(--chart-other)" : `var(--series-${i + 1})`);
  const largest = s.positions[0];
  return (
    <ChartFrame
      className="mt-6"
      title={S.allocation}
      level={4}
      table={() => (
        <DataTable label={S.tableLabel} bleed="none" density="compact" className="max-w-xl">
          <thead>
            <tr>
              <Th>{by === "position" ? S.cols.holding : S.cols.industry}</Th>
              <Th num>{S.cols.value}</Th>
              <Th num>{S.cols.weight}</Th>
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => (
              <tr key={g.key}>
                <RowHeader>{by === "industry" ? (g.key === "" ? S.unknownIndustry : titleCase(g.key)) : g.key}</RowHeader>
                <Td num>{fmtMoney(g.value, "USD", lang)}</Td>
                <Td num>{pct(g.weight, lang)}</Td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        {largest && (
          <p className="num text-sm" data-testid="largest">
            {fill(S.largest, { s: largest.key, p: pct(largest.weight, lang) })}
          </p>
        )}
        <Segmented
          label={S.groupBy}
          value={by}
          onChange={setBy}
          options={[
            { value: "position", label: S.byPosition },
            { value: "industry", label: S.byIndustry },
          ]}
        />
      </div>
      {by === "industry" && !industriesKnown ? (
        <Skeleton className="mt-3 h-3 w-full" />
      ) : (
        <>
          {/* The bar is a picture of the list under it, which carries the names and figures. */}
          <div className="mt-3 flex h-3 w-full gap-0.5 overflow-hidden rounded" aria-hidden="true" data-testid="allocation-bar">
            {slices.map((w, i) => (
              <span key={w.key ?? "other"} className="h-full min-w-0.5 first:rounded-l last:rounded-r" style={{ flexGrow: w.weight, flexBasis: 0, background: colorOf(w.key, i) }} />
            ))}
          </div>
          <ul className="num mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground" data-testid="allocation">
            {slices.map((w, i) => (
              <li key={w.key ?? "other"} className="inline-flex min-w-0 items-center gap-1.5">
                <span aria-hidden="true" className="size-2.5 shrink-0 rounded-sm" style={{ background: colorOf(w.key, i) }} />
                <span className="truncate text-fg">{nameOf(w.key)}</span>
                <span>{pct(w.weight, lang)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </ChartFrame>
  );
}

const pct = (w: number, lang: Lang) => `${fmtNum(w * 100, lang, 1)}%`;
