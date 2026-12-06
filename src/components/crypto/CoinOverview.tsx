"use client";

// A coin's overview on the stock page: the chart, how much it has moved (on a 365-day year), why
// there are no company tabs, and your research. The figures read the same daily prices as the
// chart (/api/history, shared): no extra request.
import dynamic from "next/dynamic";
import { useMemo } from "react";
import { coinStats } from "@/lib/crypto";
import { fmtAsOf, fmtDate, fmtFixed } from "@/lib/format";
import { fill, useI18n } from "@/lib/i18n";
import type { Q } from "@/lib/quant";
import type { PriceHistory } from "@/lib/types";
import { useResource } from "@/lib/useResource";
import { ResearchCard } from "../research/FairValue";
import { IssueNote, Skeleton } from "../ui";
import { Stat, StatList } from "../ui/stat";

const StockChart = dynamic(() => import("../StockChart"), { loading: () => <Skeleton className="h-[min(60vh,540px)] min-h-[400px]" /> });

type Lang = "es" | "en";
const signedPct = (v: number, lang: Lang) => `${fmtFixed(v * 100, lang, 1, true)}%`;

export default function CoinOverview({ symbol, name, exchange, price, onResearch }: { symbol: string; name: string; exchange?: string; price: number | null; onResearch: () => void }) {
  const { t } = useI18n();
  const C = t.crypto;
  return (
    <div className="flex flex-col gap-6 lg:grid lg:grid-cols-3 lg:items-start lg:gap-4">
      <div className="order-2 min-w-0 scroll-mt-[calc(var(--app-header,57px)+3.5rem)] lg:order-1 lg:col-span-2" id="price">
        <StockChart symbol={symbol} exchange={exchange} />
      </div>
      <div className="order-1 min-w-0 space-y-6 lg:order-2">
        <Figures symbol={symbol} />
        <section aria-labelledby="coin-none" className="max-w-[68ch]" data-testid="coin-no-fundamentals">
          <h2 id="coin-none" className="text-sm font-semibold">
            {C.none.title}
          </h2>
          <p className="mt-1 text-ui leading-relaxed text-muted-foreground">{fill(C.none.body, { name })}</p>
        </section>
        <div className="empty:hidden">
          <ResearchCard symbol={symbol} price={price} onOpen={onResearch} />
        </div>
      </div>
    </div>
  );
}

function Figures({ symbol }: { symbol: string }) {
  const { t, lang } = useI18n();
  const F = t.crypto.figures;
  const { state, retry } = useResource<PriceHistory>(`/api/history/${encodeURIComponent(symbol)}`, { shared: true });
  const stats = useMemo(() => (state.status === "ok" ? coinStats(state.data.days) : null), [state]);
  const na = (q: Q<unknown>) => (q.ok ? undefined : q.reason === "too_short" ? F.na.too_short : F.na.other);

  let body: React.ReactNode;
  if (state.status === "loading")
    body = (
      <div className="mt-3 grid grid-cols-2 gap-x-6 gap-y-5" aria-busy="true">
        {[0, 1, 2, 3].map((i) => (
          <div key={i}>
            <Skeleton className="h-4 w-20" />
            <Skeleton className="mt-1 h-6 w-16" />
          </div>
        ))}
      </div>
    );
  else if (state.status === "error") body = <IssueNote issue={state.issue} onRetry={retry} className="mt-3" />;
  else if (!stats) body = <p className="mt-2 text-ui text-muted-foreground">{F.na.too_short}</p>;
  else {
    const src = state.data.source === "DEMO" ? t.data.demoSource : "Financial Modeling Prep";
    body = (
      <>
        <StatList className="mt-3 grid-cols-2 gap-x-6 gap-y-5" data-testid="coin-figures">
          <Stat
            label={F.oneYear}
            value={stats.oneYear.ok ? <span data-testid="coin-year">{signedPct(stats.oneYear.value, lang)}</span> : null}
            tone={stats.oneYear.ok ? (stats.oneYear.value > 0 ? "up" : stats.oneYear.value < 0 ? "down" : undefined) : undefined}
            meta={stats.oneYear.ok ? fill(F.oneYearMeta, { d: fmtDate(stats.from, lang) }) : na(stats.oneYear)}
          />
          <Stat
            label={F.volatility}
            value={stats.volatility.ok ? <span data-testid="coin-volatility">{`${fmtFixed(stats.volatility.value * 100, lang, 1)}%`}</span> : null}
            meta={stats.volatility.ok ? F.volatilityMeta : na(stats.volatility)}
          />
          <Stat
            label={F.worstFall}
            value={stats.worstFall.ok ? <span data-testid="coin-fall">{signedPct(-stats.worstFall.value.depth, lang)}</span> : null}
            meta={
              stats.worstFall.ok
                ? `${fill(F.worstFallMeta, { from: fmtDate(stats.worstFall.value.peak, lang), to: fmtDate(stats.worstFall.value.trough, lang) })} · ${stats.worstFall.value.recovery ? fill(F.recovered, { d: fmtDate(stats.worstFall.value.recovery, lang) }) : F.notRecovered}`
                : na(stats.worstFall)
            }
          />
          <Stat
            label={F.worstDay}
            value={stats.worstDay.ok ? signedPct(stats.worstDay.value.change, lang) : null}
            meta={stats.worstDay.ok ? fmtDate(stats.worstDay.value.date, lang) : na(stats.worstDay)}
          />
        </StatList>
        <p className="mt-3 text-2xs leading-relaxed text-muted-foreground">
          {fill(F.source, { src, from: fmtDate(state.data.days[0].time, lang), to: fmtDate(stats.to, lang) })}{" "}
          {t.data.updated} <time dateTime={state.fetchedAt}>{fmtAsOf(state.fetchedAt, lang)}</time>
        </p>
      </>
    );
  }
  return (
    <section aria-labelledby="coin-figures">
      <h2 id="coin-figures" className="text-sm font-semibold">
        {F.title}
      </h2>
      {body}
    </section>
  );
}
