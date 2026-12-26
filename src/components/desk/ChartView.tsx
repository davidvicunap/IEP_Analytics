"use client";

import dynamic from "next/dynamic";
import type { StockIdentity } from "@/lib/data";
import { fmtAsOf, fmtBig, fmtDate, fmtNum, fmtPrice, rangePosition } from "@/lib/format";
import { fill, useI18n } from "@/lib/i18n";
import type { DataIssue, DataSource, Quote } from "@/lib/types";
import ChartSkeleton from "../chart/ChartSkeleton";
import ConditionCard from "../ConditionCard";
import ExplainPanel from "../ExplainPanel";
import NextEarnings from "../NextEarnings";
import QuarterCard from "../QuarterCard";
import { FairValueLine, ResearchCard, ThesisButton } from "../research/FairValue";
import { Change, Provenance } from "../ui";

const StockChart = dynamic(() => import("../StockChart"), { loading: () => <ChartSkeleton /> });

/** The price across the page, then what to know about the company now: its condition, your thesis, the latest quarter. */
export default function ChartView({ identity, quote, quoteFetchedAt, priceIssue, source, onResearch, onRead }: { identity: StockIdentity; quote: Quote | null; quoteFetchedAt: string | null; priceIssue: DataIssue | null; source: DataSource; onResearch: () => void; onRead: (name: string) => void }) {
  const symbol = identity.symbol;
  return (
    <div className="space-y-6">
      <div id="price" className="min-w-0 scroll-mt-[calc(var(--app-header,57px)+4rem)]">
        <StockChart symbol={symbol} exchange={identity.exchange} />
      </div>
      <section className="flex flex-wrap items-start justify-between gap-x-8 gap-y-4 border-b border-border pb-5">
        <div className="min-w-0 flex-1 basis-80">
          {quote && <KeyFacts quote={quote} />}
          <NextEarnings symbol={symbol} />
          <FairValueLine symbol={symbol} price={quote?.price ?? null} onOpen={onResearch} />
          <Basis quote={quote} fetchedAt={quoteFetchedAt} issue={priceIssue} source={source} />
        </div>
        <ThesisButton symbol={symbol} onOpen={onResearch} className="max-sm:w-full" />
      </section>
      <div className="grid gap-x-12 gap-y-8 @3xl:grid-cols-2 @3xl:items-start">
        <div className="min-w-0">
          <ConditionCard symbol={symbol} />
        </div>
        <div className="min-w-0 space-y-8 @3xl:[&>*:first-child]:border-t-0 @3xl:[&>*:first-child]:pt-0">
          <ResearchCard symbol={symbol} price={quote?.price ?? null} onOpen={onResearch} />
          <QuarterCard symbol={symbol} onRead={onRead} />
          <ExplainPanel symbol={symbol} />
        </div>
      </div>
    </div>
  );
}

/** Which price the page shows and why, in a sentence: the one-line header has no room for it. */
function Basis({ quote, fetchedAt, issue, source }: { quote: Quote | null; fetchedAt: string | null; issue: DataIssue | null; source: DataSource }) {
  const { t, lang } = useI18n();
  const why = issue ? t.stock.priceWhy[issue] : "";
  if (!quote)
    return (
      <p className="text-ui text-muted-foreground" data-price-note="none">
        <span className="font-medium text-foreground">{t.stock.priceMissing}.</span> {why} {t.stock.priceMissingHint}
      </p>
    );
  if (!quote.basis) return <Provenance source={source} asOf={quote.asOf ?? fetchedAt ?? undefined} className="mt-2" />;
  return (
    <p className="mt-2 text-xs text-muted-foreground" data-price-note={quote.basis}>
      {quote.basis === "close" ? fill(t.stock.priceClose, { d: fmtDate(quote.asOf ?? "", lang) }) : fill(t.stock.priceStored, { d: fmtAsOf(fetchedAt ?? quote.asOf, lang) })} {why}
    </p>
  );
}

/** The day's move in money, the company's size, where the price sits in its 52-week range, and today's volume. */
function KeyFacts({ quote: q }: { quote: Quote }) {
  const { t, lang } = useI18n();
  const facts: [string, React.ReactNode][] = [[t.ux.vsPrevClose, <Change key="c" value={q.change} pct={q.changePercent} />]];
  if (q.marketCap !== undefined) facts.push([t.stock.marketCap, `$${fmtBig(q.marketCap, lang)}`]);
  if (q.yearLow !== undefined && q.yearHigh !== undefined) facts.push([t.stock.yearRange, <YearRange key="r" low={q.yearLow} high={q.yearHigh} price={q.price} />]);
  if (q.volume !== undefined) facts.push([t.stock.volume, fmtBig(q.volume, lang)]);
  return (
    <dl className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
      {facts.map(([k, v]) => (
        <div key={k} className="flex items-center gap-2">
          <dt className="text-muted-foreground">{k}</dt>
          <dd className="num font-medium">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Low, a track with today's price on it, high. The position is also said in words, for screen readers and on hover. */
function YearRange({ low, high, price }: { low: number; high: number; price: number }) {
  const { t, lang } = useI18n();
  const at = rangePosition(low, high, price);
  const said = fill(t.stock.rangeAt, { p: fmtNum(at, lang, 0) });
  return (
    <span className="inline-flex items-center gap-2">
      <span>{fmtPrice(low, lang)}</span>
      <span role="img" aria-label={said} title={said} className="relative h-1 w-16 rounded-full bg-line-strong sm:w-24">
        <span className="absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-fg ring-2 ring-bg" style={{ left: `${at}%` }} />
      </span>
      <span>{fmtPrice(high, lang)}</span>
    </span>
  );
}
