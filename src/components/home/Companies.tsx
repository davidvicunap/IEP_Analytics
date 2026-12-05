"use client";

import Link from "next/link";
import { useCallback, useMemo, useState } from "react";
import { fill, useI18n } from "@/lib/i18n";
import { fmtDate, fmtNum, fmtPrice } from "@/lib/format";
import type { CanvasDoc } from "@/lib/canvas";
import { symbolsOf, useCanvasesByDate } from "@/lib/canvasClient";
import { companyRows, nextEvent, type NextEvent } from "@/lib/companies";
import { BENCHMARKS } from "@/lib/dashboard";
import { fmtMoney } from "@/lib/money";
import { holdingLight, holdingReasons, type Light, type Reason } from "@/lib/portfolio";
import { upside } from "@/lib/research";
import { useNotes, useTheses } from "@/lib/researchClient";
import { useSnapshots } from "@/lib/snapshotClient";
import { sparkSummary } from "@/lib/sparklines";
import { useSparklines, type SparkState } from "@/lib/sparklinesClient";
import { useSymbolInfo } from "@/lib/symbolsClient";
import { isWatched } from "@/lib/thesis";
import { book, positions, type Position } from "@/lib/trades";
import { useTrades } from "@/lib/tradesClient";
import { useQuotes } from "@/lib/useQuotes";
import { useHydrated, useWatchlist } from "@/lib/watchlist";
import { Sparkline } from "../chart/Sparkline";
import { CanvasIcon } from "../icons";
import SyncNote from "../SyncNote";
import { signedPct } from "../research/ResearchPanel";
import { StatusBadge } from "../research/Thesis";
import FairValueEdit from "./FairValueEdit";
import PortfolioSummary from "./PortfolioSummary";
import { Change, IssueNote, Provenance, Skeleton, StatusMessage } from "../ui";

type Lang = "es" | "en";
const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const signedUsd = (v: number, lang: Lang) => `${v > 0 ? "+" : ""}${fmtMoney(v, "USD", lang)}`;
const REASON_TONE: Record<Light, string> = { red: "text-down", amber: "text-warn", green: "text-muted-foreground", gray: "text-muted-foreground" };

/**
 * Your companies: every notebook, every stock you hold and every one you follow, in one list.
 * Today's price next to your fair value, what you own and what it's worth, the next thing to
 * know (an alert, a new filing, results soon) and a way into its canvas.
 */
export default function Companies({ initialFollowed = null }: { initialFollowed?: string[] | null }) {
  const { t, lang } = useI18n();
  const R = t.research;
  const H = t.hub;
  const notesRes = useNotes();
  const notes = notesRes.state.status === "ok" ? notesRes.state.data : notesRes.state.status === "loading" ? (notesRes.state.previous?.data ?? null) : null;
  const tradesRes = useTrades();
  const trades = tradesRes.state.status === "ok" ? tradesRes.state.data : tradesRes.state.status === "loading" ? (tradesRes.state.previous?.data ?? null) : null;
  const info = useSymbolInfo(useMemo(() => [...new Set((trades ?? []).map((x) => x.symbol))], [trades]));
  const ledger = useMemo(() => book(trades ?? [], info.splits), [trades, info.splits]);
  const open = useMemo(() => positions(ledger.open), [ledger]);
  const held = open.map((p) => p.symbol);

  const local = useWatchlist().list;
  const hydrated = useHydrated();
  // Canvases live in this browser: none on the server render and hydration.
  const canvases = useCanvasesByDate();
  const canvasFor = (symbol: string): CanvasDoc | null => (hydrated ? (canvases.find((c) => symbolsOf(c).includes(symbol)) ?? null) : null);
  // The server render and hydration use the list this browser last mirrored to a cookie (null: unknown, so wait for it).
  const followed = hydrated ? local : (initialFollowed ?? local);
  // Notebooks first (in their order), then stocks held without one, then those only followed.
  const rows = useMemo(() => companyRows({ notes: (notes ?? []).map((n) => n.symbol), held, followed }), [notes, held, followed]);
  const symbols = useMemo(() => rows.map((r) => r.symbol), [rows]);
  const ready = !!notes && (!!trades || tradesRes.state.status === "error") && (hydrated || initialFollowed !== null);
  // With holdings, SPY and QQQ are priced in the same request, for the summary's comparison.
  const priced = useMemo(() => (open.length > 0 ? [...new Set([...symbols, ...BENCHMARKS])] : symbols), [symbols, open.length]);
  const q = useQuotes(priced, { enabled: ready && symbols.length > 0 });
  const price = (s: string) => q.items.find((i) => i.symbol === s)?.quote?.price ?? null;
  const theses = useTheses();
  const statusOf = (s: string) => (theses.state.status === "ok" ? theses.state.data.items.find((i) => i.symbol === s)?.status : undefined);
  const unseenAlerts = (s: string) => (theses.state.status === "ok" ? (theses.state.data.items.find((i) => i.symbol === s)?.alerts.filter((a) => !a.dismissedAt).length ?? 0) : 0);
  const snaps = useSnapshots(symbols, ready);
  const sparks = useSparklines(symbols, ready);
  const quoteOf = useCallback((s: string) => q.items.find((i) => i.symbol === s)?.quote ?? null, [q.items]);
  const industryOf = (s: string) => {
    const snap = snaps.state[s];
    return !snap || snap.status === "loading" ? undefined : snap.status === "ok" ? (snap.data.industry ?? null) : null;
  };
  const [today] = useState(localToday);

  if (notesRes.state.status === "error") return <IssueNote issue={notesRes.state.issue} onRetry={notesRes.retry} className="mt-3" />;
  if (!ready)
    return (
      <div className="mt-3 space-y-2" aria-busy="true">
        <p role="status" className="sr-only">{t.ux.loading}</p>
        <Skeleton className="h-16" />
        <Skeleton className="h-16" />
      </div>
    );
  if (symbols.length === 0)
    return (
      <div className="mt-3 max-w-[64ch]">
        <p className="text-sm text-muted-foreground">{R.pageEmpty}</p>
        <h3 className="mt-5 text-sm font-semibold">{H.howTitle}</h3>
        <ol className="mt-3 space-y-3 text-body leading-relaxed">
          {H.how.map((step, i) => (
            <li key={i} className="flex items-start gap-3">
              <span className="num grid size-7 shrink-0 place-items-center rounded-full bg-info-bg text-ui font-semibold text-info ring-1 ring-sky-200 dark:ring-sky-800" aria-hidden="true">
                {i + 1}
              </span>
              <span className="pt-0.5">{step}</span>
            </li>
          ))}
        </ol>
        {tradesRes.state.status === "error" && <IssueNote issue={tradesRes.state.issue} onRetry={tradesRes.retry} className="mt-4" />}
      </div>
    );

  const reasonsOf = (p: Position): Reason[] => {
    const note = notes!.find((n) => n.symbol === p.symbol);
    const snap = snaps.state[p.symbol];
    const filings = snap?.status === "ok" && snap.data.filings.ok ? snap.data.filings.data : null;
    return holdingReasons({
      position: p,
      price: price(p.symbol),
      stop: note?.closed ? null : (note?.stop ?? null),
      thesis: statusOf(p.symbol) ?? null,
      nextResults: filings?.nextResults?.date ?? null,
      lastReport: filings?.report ? { form: filings.report.form, filed: filings.report.filed } : null,
      listing: info.listing(p.symbol),
      today,
    });
  };
  const asOf = q.items.map((i) => i.fetchedAt).filter((x): x is string => !!x).sort().at(-1);
  // Columns with nothing to show are left out: the gap with no fair value set, the 3-month line when none could be drawn.
  const showGap = rows.some(({ symbol: s }) => upside(notes!.find((n) => n.symbol === s)?.fairValue ?? null, price(s)) !== null);
  const showSpark = !symbols.every((s) => sparks.state[s]?.status === "error");
  const sparkThrough = symbols
    .map((s) => sparks.state[s])
    .map((st) => (st?.status === "ok" ? st.data.points.at(-1)?.time : undefined))
    .filter((x): x is string => !!x)
    .sort()
    .at(-1);
  const missing = q.loading ? 0 : q.items.filter((i) => symbols.includes(i.symbol) && !i.quote && i.error).length;

  return (
    <>
      {open.length > 0 && (
        <PortfolioSummary
          lots={ledger.open}
          trades={trades ?? []}
          oversold={ledger.oversold.length > 0}
          quoteOf={quoteOf}
          industryOf={industryOf}
          loading={q.loading}
          source={q.source}
          asOf={asOf}
          today={today}
        />
      )}
      {tradesRes.state.status === "error" && <IssueNote issue={tradesRes.state.issue} onRetry={tradesRes.retry} className="mt-2" />}
      {/* Column names once, above the list; each value also carries its name for screen readers. */}
      <div className="mt-3 hidden items-end gap-2 pb-2 text-xs text-muted-foreground sm:flex" aria-hidden="true">
        <span className="flex-1" />
        <span className="num flex gap-4 pr-2 text-right">
          {showSpark && <span className="w-16">{H.spark.col}</span>}
          <span className="w-24">{R.cols.fair}</span>
          <span className="w-24">{R.cols.price}</span>
          {showGap && <span className="w-16">{R.cols.gap}</span>}
        </span>
        <span className="w-9" />
      </div>
      <ul className="mt-2 divide-y divide-line border-y border-line sm:mt-0" data-testid="companies">
        {rows.map(({ symbol: s, followed: isFollowed }) => {
          const n = notes!.find((x) => x.symbol === s);
          const pos = open.find((p) => p.symbol === s);
          const quote = quoteOf(s);
          const p = quote?.price ?? null;
          const gap = n ? upside(n.fairValue, p) : null;
          const canvas = canvasFor(s);
          const status = n?.closed ? "closed" : n && isWatched(n) ? statusOf(s) : undefined;
          const snap = snaps.state[s];
          const filings = snap?.status === "ok" && snap.data.filings.ok ? snap.data.filings.data : null;
          // Held stocks say what matters about the position; the rest, the next thing to know.
          const next = pos ? null : nextEvent({ alerts: unseenAlerts(s), recent: filings?.recent ?? [], nextResults: filings?.nextResults ?? null, today });
          const canvasLabel = canvas ? fill(H.openCanvasTitle, { s }) : fill(H.newCanvasFor, { s });
          return (
            <li key={s} className="group flex items-start gap-2" data-testid={`company-${s}`}>
              {/* The whole row opens the stock (the ticker's link stretches over it); your fair value is its own control on top. */}
              <div className="relative -ml-2 flex min-w-0 flex-1 items-start gap-4 rounded-lg px-2 py-3 hover:bg-panel-2">
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <Link
                      href={n || pos ? `/stock/${encodeURIComponent(s)}?tab=research` : `/stock/${encodeURIComponent(s)}`}
                      prefetch={false}
                      className="font-semibold after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-primary"
                    >
                      {s}
                    </Link>
                    {status && <StatusBadge status={status} />}
                    {!n && !pos && isFollowed && <span className="text-xs text-muted-foreground">{H.following}</span>}
                  </span>
                  <span className={`mt-0.5 block line-clamp-2 text-sm leading-relaxed ${n?.thesis ? "" : "text-muted-foreground"}`}>
                    {/* Your thesis; else the company's name, or, for a stock you hold, the nudge to write one. */}
                    {n?.thesis || (pos ? R.noThesis : (quote?.name ?? (n ? R.noThesis : H.noThesisYet)))}
                  </span>
                  {/* Phones: your fair value sits under the name, with how far the price is from it. */}
                  <span className="num mt-1 flex flex-wrap items-center gap-x-1.5 text-ui text-muted-foreground sm:hidden">
                    {n?.fairValue != null && <span>{R.cols.fair}</span>}
                    <FairValueEdit symbol={s} note={n} price={p} layout="line" after={gap !== null && <span>· {signedPct(gap, lang)}</span>} />
                  </span>
                  {pos && <Holding p={pos} price={p} reasons={reasonsOf(pos)} lang={lang} />}
                  {next && <NextLine event={next} lang={lang} />}
                </span>
                <span className="num flex shrink-0 gap-4 text-right text-sm">
                  {showSpark && (
                    <span className="hidden w-16 justify-end pt-0.5 sm:flex" data-testid={`spark-${s}`}>
                      <SparkCell symbol={s} state={sparks.state[s]} lang={lang} />
                    </span>
                  )}
                  <span className="hidden w-24 justify-end sm:flex">
                    <span className="sr-only">{R.cols.fair}: </span>
                    <FairValueEdit symbol={s} note={n} price={p} layout="cell" />
                  </span>
                  <span className="w-24">
                    <span className="sr-only">{R.cols.price}: </span>
                    {p === null ? <span className="text-muted-foreground">—</span> : <span className="font-medium" data-quote>{fmtPrice(p, lang)}</span>}
                    {/* The day's change line is kept empty until the quote arrives, so rows don't grow. */}
                    <span className="block min-h-4 text-xs">{quote && <Change pct={quote.changePercent} className="text-xs" />}</span>
                  </span>
                  {showGap && (
                    <span className="hidden w-16 sm:block">
                      <span className="sr-only">{R.cols.gap}: </span>
                      {gap === null ? <span className="text-muted-foreground">—</span> : signedPct(gap, lang)}
                    </span>
                  )}
                </span>
              </div>
              {/* Into its canvas. With a mouse it shows on the row you're on; on touch it's always there. */}
              <Link
                href={canvas ? `/canvas?c=${encodeURIComponent(canvas.id)}` : `/canvas?new=1&s=${encodeURIComponent(s)}`}
                prefetch={false}
                title={canvasLabel}
                aria-label={canvasLabel}
                className="mt-2 grid h-11 w-11 shrink-0 place-items-center rounded-lg text-muted-foreground transition-opacity duration-150 hover:bg-panel-2 hover:text-fg focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 pointer-fine:opacity-0 sm:mt-1.5 sm:h-9 sm:w-9"
              >
                <CanvasIcon size={16} />
              </Link>
            </li>
          );
        })}
      </ul>
      {q.issue ? (
        <StatusMessage tone="warn" className="mt-3">
          {t.ux.requestIssues[q.issue]}{" "}
          {q.issue === "beta_expired" && (
            <a href="/beta?next=%2F" className="link">
              {t.ux.signInAgain}
            </a>
          )}
        </StatusMessage>
      ) : (
        missing > 0 && <p className="mt-2 text-xs text-muted-foreground">{fill(t.ux.partial, { n: missing, total: symbols.length })}</p>
      )}
      <div className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        {q.source && <Provenance source={q.source} asOf={asOf} stale={q.items.some((i) => i.stale)} />}
        {sparkThrough && <p className="hidden text-xs text-muted-foreground sm:block">{fill(H.spark.through, { d: fmtDate(sparkThrough, lang) })}</p>}
        {/* The followed list is saved to your account: say where it is right now. */}
        {followed.length > 0 && <SyncNote className="text-xs" />}
      </div>
      {open.length === 0 && <p className="mt-3 max-w-[64ch] text-xs text-muted-foreground">{H.addHolding}</p>}
    </>
  );
}

/** A row's 3-month line, a dash with its reason when there's none, a placeholder of its size while it loads. */
function SparkCell({ symbol, state, lang }: { symbol: string; state: SparkState | undefined; lang: Lang }) {
  const { t } = useI18n();
  const S = t.hub.spark;
  if (!state || state.status === "loading") return <span className="block h-5 w-16 animate-pulse rounded-md bg-muted motion-reduce:animate-none" aria-hidden="true" />;
  const sum = state.status === "ok" ? sparkSummary(state.data.points) : null;
  if (state.status === "error" || !sum) {
    const why = state.status === "error" && state.issue === "not_stored" ? S.notStored : S.failed;
    return (
      <span className="text-muted-foreground" title={why}>
        <span aria-hidden="true">—</span>
        <span className="sr-only">{why}</span>
      </span>
    );
  }
  const label = fill(S.label, {
    s: symbol,
    a: fmtPrice(sum.first.close, lang),
    d1: fmtDate(sum.first.time, lang),
    b: fmtPrice(sum.last.close, lang),
    d2: fmtDate(sum.last.time, lang),
    p: signedPct(sum.change, lang),
  });
  return <Sparkline points={state.data.points} label={label} className="block" />;
}

/** The next thing to know about a stock you don't hold: an alert, a new filing, results soon. */
function NextLine({ event: e, lang }: { event: NextEvent; lang: Lang }) {
  const { t } = useI18n();
  const N = t.hub.next;
  const text =
    e.kind === "alert"
      ? e.count === 1
        ? N.alertOne
        : fill(N.alerts, { n: e.count })
      : e.kind === "filed"
        ? fill(N.filed, { f: e.form, d: fmtDate(e.filed, lang) })
        : e.days === 0
          ? N.resultsToday
          : e.days === 1
            ? N.resultsTomorrow
            : fill(N.results, { d: fmtDate(e.date, lang), n: e.days });
  return (
    <span className={`mt-1 block text-ui ${e.kind === "alert" ? "text-warn" : "text-muted-foreground"}`} data-next={e.kind}>
      {text}
    </span>
  );
}

/** What you own of it, what it's worth now and the one thing to look at. */
function Holding({ p, price, reasons, lang }: { p: Position; price: number | null; reasons: Reason[]; lang: Lang }) {
  const { t } = useI18n();
  const P = t.portfolio;
  const gain = price === null ? null : p.shares * price - p.cost;
  const top = reasons[0];
  const light = holdingLight(reasons);
  return (
    <span className="mt-1 block text-ui" data-testid={`holding-${p.symbol}`}>
      <span className="num block text-muted-foreground">
        {fill(P.position, { n: fmtNum(p.shares, lang, 6), w: p.shares === 1 ? P.shareWord.one : P.shareWord.many, c: fmtMoney(p.avgPrice, "USD", lang) })}
        {price !== null && (
          <>
            {" · "}
            {fmtMoney(p.shares * price, "USD", lang)}{" "}
            <span className={gain! > 0 ? "text-up" : gain! < 0 ? "text-down" : ""}>
              {signedUsd(gain!, lang)} ({signedPct(gain! / p.cost, lang)})
            </span>
          </>
        )}
      </span>
      {top && top.kind !== "ok" && (
        <span className={`block ${REASON_TONE[light]}`}>
          <span className="sr-only">{P.light[light]}: </span>
          {reasonText(top, P, lang)}
        </span>
      )}
    </span>
  );
}

function reasonText(r: Reason, P: ReturnType<typeof useI18n>["t"]["portfolio"], lang: Lang): string {
  const R = P.reason;
  switch (r.kind) {
    case "delisted":
      return R.delisted;
    case "renamed":
      return fill(R.renamed, { to: r.to });
    case "noPrice":
      return R.noPrice;
    case "belowStop":
      return fill(R.belowStop, { s: fmtMoney(r.stop, "USD", lang) });
    case "atRisk":
      return R.atRisk;
    case "results":
      return r.days === 0 ? R.resultsToday : r.days === 1 ? R.resultsTomorrow : fill(R.resultsDays, { n: r.days, d: fmtDate(r.date, lang) });
    case "nearStop":
      return fill(R.nearStop, { p: `${fmtNum(r.gap * 100, lang, 1)}%`, s: fmtMoney(r.stop, "USD", lang) });
    case "report":
      return fill(R.report, { f: r.form, d: fmtDate(r.filed, lang) });
    case "noExit":
      return R.noExit;
    case "ok":
      return fill(R.ok, { s: fmtMoney(r.stop, "USD", lang), p: `${fmtNum(r.gap * 100, lang, 1)}%` });
  }
}
