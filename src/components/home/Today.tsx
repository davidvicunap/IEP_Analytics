"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { fill, useI18n } from "@/lib/i18n";
import { BENCHMARKS } from "@/lib/dashboard";
import type { MarketMovers } from "@/lib/data";
import type { EarningsPayload } from "@/lib/earningsData";
import { fmtDate, fmtPrice } from "@/lib/format";
import { sharedLoader, type ViewResult } from "@/lib/resource";
import { movers, resultsWithin, worthChecking, type ResultsDate } from "@/lib/today";
import type { DataSource } from "@/lib/types";
import { useResource } from "@/lib/useResource";
import { Change, IssueNote, Skeleton, SourceNote, buttonClass } from "../ui";
import { useHubCompanies } from "./useHubCompanies";


/**
 * Beside your companies: how the market moved (SPY, QQQ), which of your companies moved most,
 * and whose results are due in the next two weeks. Read from the same prices and SEC summaries
 * as the list (no request of its own, but FMP's earnings date for the few close enough to check).
 * The whole market's movers only when asked for: they cost two calls an hour.
 */
export default function Today({ initialFollowed = null }: { initialFollowed?: string[] | null }) {
  const { t, lang } = useI18n();
  const T = t.hub.today;
  const hub = useHubCompanies(initialFollowed);
  const { q, snaps, symbols, today } = hub;
  const quoteOf = (s: string) => q.items.find((i) => i.symbol === s)?.quote ?? null;
  const moving = movers(symbols.map((s) => ({ symbol: s, changePercent: quoteOf(s)?.changePercent ?? null, price: quoteOf(s)?.price ?? null })));
  // SEC estimates close enough to check against FMP's calendar.
  const estimates = symbols
    .map((s) => {
      const snap = snaps.state[s];
      const next = snap?.status === "ok" && snap.data.filings.ok ? snap.data.filings.data.nextResults : null;
      return next && worthChecking(next.date, today) ? { symbol: s, date: next.date } : null;
    })
    .filter((x): x is { symbol: string; date: string } => x !== null);
  const listed = useListedDates(estimates.map((e) => e.symbol));
  const snapsSettled = symbols.every((s) => snaps.state[s] && snaps.state[s].status !== "loading");
  const due = resultsWithin(
    estimates.flatMap((e): ResultsDate[] => {
      const r = listed[e.symbol];
      // FMP's listed date wins; otherwise the SEC estimate the row already shows.
      if (r?.ok && r.data.next.kind === "listed") return [{ symbol: e.symbol, date: r.data.next.date, kind: "listed" }];
      return [{ symbol: e.symbol, date: e.date, kind: "estimated" }];
    }),
    today,
  );
  const asOf = q.items.map((i) => i.fetchedAt).filter((x): x is string => !!x).sort().at(-1);

  if (!hub.ready || symbols.length === 0) return null;
  const rowsShown = Math.min(symbols.length, 5);
  return (
    <section aria-labelledby="hub-today" data-testid="today">
      <h2 id="hub-today" className="section-title flex min-h-9 items-center">
        {T.title}
      </h2>
      <p className="num mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm" data-testid="market-line">
        <span className="sr-only">{T.market}: </span>
        {BENCHMARKS.map((b) => {
          const qb = quoteOf(b);
          return (
            <span key={b} className="inline-flex items-center gap-1.5">
              <span className="font-medium">{b}</span>
              {qb ? <Change pct={qb.changePercent} /> : q.loading ? <Skeleton className="h-4 w-12" /> : <span className="text-muted-foreground">—</span>}
            </span>
          );
        })}
      </p>

      <h3 className="mt-5 text-ui font-medium text-muted-foreground">{T.moving}</h3>
      {q.loading ? (
        <ul className="mt-1" aria-hidden="true">
          {Array.from({ length: rowsShown }, (_, i) => (
            <li key={i} className="flex min-h-11 items-center">
              <Skeleton className="h-4 w-full" />
            </li>
          ))}
        </ul>
      ) : moving.length === 0 ? (
        <p className="mt-1 text-sm text-muted-foreground">{T.noPrices}</p>
      ) : (
        <ul className="mt-1 divide-y divide-line" data-testid="movers">
          {moving.map((m) => (
            <li key={m.symbol}>
              <Link href={`/stock/${encodeURIComponent(m.symbol)}`} prefetch={false} className="-mx-2 flex min-h-11 items-center justify-between gap-3 rounded-lg px-2 hover:bg-panel-2">
                <span className="font-semibold">{m.symbol}</span>
                <span className="num flex items-center gap-3 text-sm">
                  <span className="text-muted-foreground">{fmtPrice(m.price ?? undefined, lang)}</span>
                  <Change pct={m.changePercent!} className="w-16 justify-end" />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}

      <h3 className="mt-5 text-ui font-medium text-muted-foreground">{T.results}</h3>
      {!snapsSettled ? (
        // One row's height: the usual answer is none or one.
        <div className="mt-1 py-2" aria-hidden="true">
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="mt-1.5 h-3 w-1/2" />
        </div>
      ) : due.length === 0 ? (
        <p className="mt-1 text-sm text-muted-foreground" data-testid="results-none">
          {T.resultsNone}
        </p>
      ) : (
        <ul className="mt-1 divide-y divide-line" data-testid="results">
          {due.map((r) => (
            <li key={r.symbol} className="flex min-h-11 flex-wrap items-baseline justify-between gap-x-3 py-2">
              <Link href={`/stock/${encodeURIComponent(r.symbol)}`} prefetch={false} className="font-semibold underline-offset-4 hover:underline">
                {r.symbol}
              </Link>
              <span className="num text-right text-sm">
                {fmtDate(r.date, lang)} · {r.days === 0 ? T.when.today : r.days === 1 ? T.when.tomorrow : fill(T.when.days, { n: r.days })}
                <span className="block text-xs text-muted-foreground">{r.kind === "listed" ? T.listed : T.estimated}</span>
              </span>
            </li>
          ))}
        </ul>
      )}

      <WholeMarket />
      <SourceNote className="mt-3" source={fill(T.sources, { q: q.source === "DEMO" ? t.data.demoSource : "Financial Modeling Prep" })} asOf={asOf} />
    </section>
  );
}

/** FMP's listed results date for each symbol (one call a day per stock, shared with the stock page). */
function useListedDates(symbols: string[]): Record<string, ViewResult<EarningsPayload> | undefined> {
  const [state, setState] = useState<Record<string, ViewResult<EarningsPayload>>>({});
  const key = symbols.join(",");
  useEffect(() => {
    let live = true;
    for (const s of key ? key.split(",") : [])
      void sharedLoader.load<EarningsPayload>(`/api/earnings/${encodeURIComponent(s)}`).then((r) => {
        if (live) setState((prev) => ({ ...prev, [s]: r }));
      });
    return () => {
      live = false;
    };
  }, [key]);
  return state;
}

/** The market's biggest moves, behind a button: asked for only by someone who wants them. */
function WholeMarket() {
  const { t } = useI18n();
  const T = t.hub.today;
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-5">
      <button type="button" className={buttonClass("ghost", true, "-ml-3")} aria-expanded={open} aria-controls="hub-market-movers" onClick={() => setOpen((o) => !o)}>
        {open ? T.wideHide : T.wideShow}
      </button>
      {open && (
        <div id="hub-market-movers" className="mt-2">
          <MarketMoversList />
        </div>
      )}
    </div>
  );
}

function MarketMoversList() {
  const { t } = useI18n();
  const T = t.hub.today;
  const { state, retry } = useResource<MarketMovers & { source: DataSource }>("/api/movers", { shared: true });
  if (state.status === "loading") return <Skeleton className="h-24 w-full" />;
  if (state.status === "error") return <IssueNote issue={state.issue} onRetry={retry} />;
  const lists = [
    ["up", state.data.gainers.slice(0, 5)],
    ["down", state.data.losers.slice(0, 5)],
  ] as const;
  return (
    <div data-testid="market-movers">
      <h3 className="sr-only">{T.wide}</h3>
      <div className="grid grid-cols-2 gap-x-6">
        {lists.map(([dir, rows]) => (
          <div key={dir} className="min-w-0">
            <h4 className="text-xs text-muted-foreground">{dir === "up" ? T.up : T.down}</h4>
            <ul className="mt-1">
              {rows.map((m) => (
                <li key={m.symbol} className="flex min-h-11 items-center justify-between gap-2 text-sm sm:min-h-9">
                  <Link href={`/stock/${encodeURIComponent(m.symbol)}`} prefetch={false} className="truncate font-medium underline-offset-4 hover:underline" title={m.name}>
                    {m.symbol}
                  </Link>
                  <Change pct={m.changePercent} />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <SourceNote className="mt-2" source={`${t.data.source}: ${state.data.source === "DEMO" ? t.data.demoSource : "Financial Modeling Prep"}`} asOf={state.fetchedAt} />
    </div>
  );
}
