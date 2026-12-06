"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { Component, Suspense, use, useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { DeepI18n, fill, useI18n } from "@/lib/i18n";
import { fmtAsOf, fmtBig, fmtDate, fmtNum, fmtPrice, rangePosition } from "@/lib/format";
import type { StockIdentity, StockSections } from "@/lib/data";
import type { DataIssue, DataSource, Profile, Quote, Result } from "@/lib/types";
import { TAB_EVENT } from "@/lib/shortcuts";
import { CRYPTO_EXCHANGE, isCrypto } from "@/lib/crypto";
import { useRecent } from "@/lib/watchlist";
import HighlightsCard, { HighlightsCardSkeleton } from "./HighlightsCard";
import ExplainPanel from "./ExplainPanel";
import QuarterCard from "./QuarterCard";
import { FairValueLine, ResearchCard, ThesisButton } from "./research/FairValue";
import NextEarnings from "./NextEarnings";
import { CanvasIcon, ClockIcon, ExternalIcon } from "./icons";
import { Change, IssueNote, Panel, Provenance, Segmented, Skeleton, StatusMessage, WatchButton, buttonClass } from "./ui";

// Tabs other than the overview load their code on first visit (then stay mounted).
const tabLoading = () => <Skeleton className="h-96" />;
const StockChart = dynamic(() => import("./StockChart"), { loading: () => <Skeleton className="h-[min(60vh,540px)] min-h-[400px]" /> });
const RatiosPanel = dynamic(() => import("./RatiosPanel"), { loading: tabLoading });
const ValuationPanel = dynamic(() => import("./ValuationPanel"), { loading: tabLoading });
const FinancialStatements = dynamic(() => import("./FinancialStatements"), { loading: tabLoading });
const FinancialHighlights = dynamic(() => import("./FinancialHighlights"), { loading: tabLoading });
const FilingsPanel = dynamic(() => import("./FilingsPanel"), { loading: tabLoading });
const InsidersPanel = dynamic(() => import("./InsidersPanel"), { loading: tabLoading });
const InstitutionsPanel = dynamic(() => import("./InstitutionsPanel"), { loading: tabLoading });
const NewsPanel = dynamic(() => import("./NewsPanel"), { loading: tabLoading });
const ResearchPanel = dynamic(() => import("./research/ResearchPanel"), { loading: tabLoading });
const CoinOverview = dynamic(() => import("./crypto/CoinOverview"), { loading: tabLoading });

type Tab = "overview" | "business" | "valuation" | "filings" | "research";
const TABS: Tab[] = ["overview", "business", "valuation", "filings", "research"];
/** A coin has no company: its price and your research only (lib/crypto.ts). */
const COIN_TABS: Tab[] = ["overview", "research"];
type BusinessView = "highlights" | "income" | "balance" | "cashflow";
type FilingsView = "filings" | "insiders" | "institutions" | "news";
const BUSINESS_VIEWS: BusinessView[] = ["highlights", "income", "balance", "cashflow"];
const FILINGS_VIEWS: FilingsView[] = ["filings", "insiders", "institutions", "news"];
type ValuationView = "comps" | "history" | "dcf";
const VALUATION_VIEWS: ValuationView[] = ["comps", "history", "dcf"];

/** Links from before the tabs were merged keep working (bookmarks, shared links, journeys). */
const LEGACY: Record<string, { tab: Tab; view?: string }> = {
  chart: { tab: "overview" },
  fundamentals: { tab: "business" },
  financials: { tab: "business", view: "income" },
  insiders: { tab: "filings", view: "insiders" },
  news: { tab: "filings", view: "news" },
};

// ---- URL state -------------------------------------------------------------------------
// The tab and its view are history entries (Back returns to the previous one).
// replace the current entry (no history spam) but stay in the URL, so a link reproduces the view.
function useStockUrlState() {
  const params = useSearchParams();
  const pathname = usePathname();
  const raw = params.get("tab");
  const legacy = raw ? LEGACY[raw] : undefined;
  const tab: Tab = legacy ? legacy.tab : raw && (TABS as string[]).includes(raw) ? (raw as Tab) : "overview";
  // Older views: "statements" (one view for all three statements) and "summary" (quality and ratios, now in highlights).
  const OLD_VIEWS: Record<string, string> = { statements: "income", summary: "highlights" };
  const rawView = legacy?.view ?? OLD_VIEWS[params.get("view") ?? ""] ?? params.get("view");
  const businessView: BusinessView = (BUSINESS_VIEWS as string[]).includes(rawView ?? "") ? (rawView as BusinessView) : "highlights";
  const filingsView: FilingsView = (FILINGS_VIEWS as string[]).includes(rawView ?? "") ? (rawView as FilingsView) : "filings";
  const valuationView: ValuationView = (VALUATION_VIEWS as string[]).includes(rawView ?? "") ? (rawView as ValuationView) : "comps";

  // Rewrite an old link to its new address once, without a history entry.
  useEffect(() => {
    if (!legacy) return;
    const p = new URLSearchParams(window.location.search);
    if (legacy.tab === "overview") p.delete("tab");
    else p.set("tab", legacy.tab);
    if (legacy.view) p.set("view", legacy.view);
    const qs = p.toString();
    window.history.replaceState(null, "", qs ? `${pathname}?${qs}` : pathname);
  }, [legacy, pathname]);

  const go = (p: URLSearchParams, push: boolean) => {
    const qs = p.toString();
    const url = qs ? `${pathname}?${qs}` : pathname;
    if (push) window.history.pushState(null, "", url);
    else window.history.replaceState(null, "", url);
  };
  const setTab = (next: Tab, view?: string) => {
    if (next === tab && !view) return;
    const p = new URLSearchParams(window.location.search);
    if (next === "overview") p.delete("tab");
    else p.set("tab", next);
    if (view) p.set("view", view);
    else p.delete("view");
    go(p, true);
  };
  const setView = (view: string) => {
    const p = new URLSearchParams(window.location.search);
    p.set("view", view);
    go(p, true);
  };
  return { tab, setTab, businessView, filingsView, valuationView, setView };
}

/** A failed section shows a message; the rest of the page keeps working. */
class SectionBoundary extends Component<{ fallback: React.ReactNode; children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    console.error(JSON.stringify({ event: "section_error", message: error instanceof Error ? error.message : String(error) }));
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

function Section({ fallback, children }: { fallback: React.ReactNode; children: React.ReactNode }) {
  const { t } = useI18n();
  return (
    <SectionBoundary fallback={<StatusMessage tone="error">{t.errors.section}</StatusMessage>}>
      <Suspense fallback={fallback}>{children}</Suspense>
    </SectionBoundary>
  );
}

// ---- Page --------------------------------------------------------------------------------

export default function StockView({
  identity,
  quote,
  quoteFetchedAt,
  priceIssue,
  sections,
}: {
  identity: StockIdentity;
  quote: Quote | null; // null: no price from any source (see getStockPage)
  quoteFetchedAt: string | null;
  priceIssue: DataIssue | null; // why the live quote failed, when it did
  sections: StockSections;
}) {
  const { t } = useI18n();
  const coin = isCrypto(identity.symbol);
  const TABS_HERE = coin ? COIN_TABS : TABS;
  const url = useStockUrlState();
  const { setTab, businessView, filingsView, valuationView, setView } = url;
  const tab: Tab = TABS_HERE.includes(url.tab) ? url.tab : "overview";
  const [visited, setVisited] = useState<Set<Tab>>(() => new Set([tab]));
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const { record } = useRecent();
  const symbol = identity.symbol;

  useEffect(() => record(symbol), [symbol, record]);
  useEffect(() => setVisited((v) => (v.has(tab) ? v : new Set(v).add(tab))), [tab]);

  // The tab bar stays under the app header as you scroll; once the company's header has gone
  // by, the bar also shows the ticker and price, and changing tab brings you back to its top.
  const pinMark = useRef<HTMLDivElement>(null);
  const [pinned, setPinned] = useState(false);
  useEffect(() => {
    const el = pinMark.current;
    if (!el) return;
    let frame = 0;
    const check = () => {
      frame = 0;
      const under = document.querySelector("header")?.getBoundingClientRect().bottom ?? 0;
      setPinned(el.getBoundingClientRect().top < under);
    };
    const later = () => {
      if (!frame) frame = requestAnimationFrame(check);
    };
    later();
    window.addEventListener("scroll", later, { passive: true });
    window.addEventListener("resize", later);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", later);
      window.removeEventListener("resize", later);
    };
  }, []);
  const choose = (k: Tab) => {
    setTab(k);
    if (pinned) pinMark.current?.scrollIntoView({ block: "start" });
  };

  const onTabKey = (e: React.KeyboardEvent, i: number) => {
    let n: number | null = null;
    if (e.key === "ArrowRight") n = (i + 1) % TABS_HERE.length;
    else if (e.key === "ArrowLeft") n = (i - 1 + TABS_HERE.length) % TABS_HERE.length;
    else if (e.key === "Home") n = 0;
    else if (e.key === "End") n = TABS_HERE.length - 1;
    if (n === null) return;
    e.preventDefault();
    choose(TABS_HERE[n]);
    tabRefs.current[n]?.focus();
  };

  // 1–5 anywhere on the page (Shortcuts): that tab, with the focus on it so its name is read out.
  useEffect(() => {
    const onTab = (e: Event) => {
      const i = (e as CustomEvent<number>).detail;
      if (!TABS_HERE[i]) return;
      e.preventDefault();
      choose(TABS_HERE[i]);
      tabRefs.current[i]?.focus({ preventScroll: true });
    };
    window.addEventListener(TAB_EVENT, onTab);
    return () => window.removeEventListener(TAB_EVENT, onTab);
  });

  const panel = (k: Tab, node: React.ReactNode) =>
    visited.has(k) || tab === k ? (
      <div key={k} role="tabpanel" id={`panel-${k}`} aria-labelledby={`tab-${k}`} hidden={tab !== k} tabIndex={0} className="outline-none">
        {node}
      </div>
    ) : null;

  return (
    <div className="space-y-5">
      <StockHeader tab={tab} identity={identity} quote={quote} quoteFetchedAt={quoteFetchedAt} priceIssue={priceIssue} source={sections.source} profile={sections.profile} goTo={setTab} />

      <div ref={pinMark} aria-hidden="true" className="!mb-0 h-px scroll-mt-[var(--app-header,57px)]" />
      <div className="sticky top-[var(--app-header,57px)] z-20 -mx-4 flex items-stretch bg-bg px-4 sm:mx-0 sm:px-0">
      <div role="tablist" aria-label={fill(t.ux.sectionsOf, { s: symbol })} className="-mx-4 pl-4 pr-12 sm:mx-0 sm:px-0 flex min-w-0 flex-1 gap-1 overflow-x-auto border-b border-line scrollbar-none [mask-image:linear-gradient(to_right,black_80%,transparent)] sm:[mask-image:none]">
        {TABS_HERE.map((k, i) => (
          <button
            key={k}
            ref={(el) => {
              tabRefs.current[i] = el;
            }}
            type="button"
            role="tab"
            id={`tab-${k}`}
            aria-selected={tab === k}
            aria-controls={`panel-${k}`}
            aria-keyshortcuts={String(i + 1)}
            tabIndex={tab === k ? 0 : -1}
            onClick={() => choose(k)}
            onKeyDown={(e) => onTabKey(e, i)}
            className={`shrink-0 h-11 px-2.5 sm:px-3 text-sm font-medium border-b-2 -mb-px transition-colors ${tab === k ? "border-fg text-fg" : "border-transparent text-muted-foreground hover:text-fg hover:border-line-strong"}`}
          >
            {t.stock.tabs[k]}
          </button>
        ))}
      </div>
        <PinnedQuote symbol={symbol} quote={quote} shown={pinned} />
      </div>

      {panel(
        "overview",
        coin ? (
          <CoinOverview symbol={symbol} name={identity.name} exchange={identity.exchange} price={quote?.price ?? null} onResearch={() => setTab("research")} />
        ) : (
          <Overview identity={identity} quote={quote} goTo={setTab} />
        ),
      )}
      {!coin && panel(
        "business",
        <div className="space-y-6">
          <SubNav label={t.stock.tabs.business} value={businessView} onChange={setView} options={BUSINESS_VIEWS.map((v) => ({ value: v, label: t.stock.views[v] }))} />
          {businessView === "highlights" ? (
            // Whitespace, not boxes, between the sections.
            <div className="space-y-12">
              <Section fallback={<Skeleton className="h-32" />}>
                <About profile={sections.profile} />
              </Section>
              <Deep>
                <FinancialHighlights symbol={symbol} />
              </Deep>
              <Deep>
                <RatiosPanel symbol={symbol} />
              </Deep>
            </div>
          ) : (
            <Deep>
              <FinancialStatements symbol={symbol} statement={businessView} />
            </Deep>
          )}
        </div>,
      )}
      {!coin && panel("valuation", <Deep><ValuationPanel symbol={symbol} view={valuationView} onView={setView} /></Deep>)}
      {!coin && panel(
        "filings",
        <div className="space-y-6">
          <SubNav label={t.stock.tabs.filings} value={filingsView} onChange={setView} options={FILINGS_VIEWS.map((v) => ({ value: v, label: t.stock.views[v] }))} />
          {filingsView === "filings" ? (
            <FilingsPanel symbol={symbol} />
          ) : filingsView === "insiders" ? (
            <Deep>
              <InsidersPanel symbol={symbol} />
            </Deep>
          ) : filingsView === "institutions" ? (
            <Deep>
              <InstitutionsPanel symbol={symbol} />
            </Deep>
          ) : (
            <NewsPanel symbol={symbol} exchange={identity.exchange} onSeeAllFilings={() => setView("filings")} />
          )}
        </div>,
      )}
      {panel("research", <ResearchPanel symbol={symbol} price={quote?.price ?? null} />)}
    </div>
  );
}

/** The views inside a tab (Business: summary or statements; Filings: filings, insiders, news). */
function SubNav<T extends string>({ label, value, onChange, options }: { label: string; value: T; onChange: (v: T) => void; options: { value: T; label: string }[] }) {
  // Scrolls on its own when it doesn't fit (five views on a 320 px phone), never the page.
  return (
    <div className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0">
      <Segmented label={label} value={value} onChange={onChange} options={options} className="inline-flex w-max" />
    </div>
  );
}

/** A tab whose text lives in the deep dictionary: waits for it like for its code. */
function Deep({ children }: { children: React.ReactNode }) {
  return (
    <Section fallback={<Skeleton className="h-96" />}>
      <DeepI18n>{children}</DeepI18n>
    </Section>
  );
}

// ---- Header ------------------------------------------------------------------------------

/** Ticker and price at the end of the pinned tab bar, so they stay in view on long tabs. Desktop only; a copy of the header, so hidden from screen readers. */
function PinnedQuote({ symbol, quote, shown }: { symbol: string; quote: Quote | null; shown: boolean }) {
  const { lang } = useI18n();
  return (
    <div aria-hidden="true" data-testid="pinned-quote" data-shown={shown} className="hidden shrink-0 border-b border-line pl-4 sm:flex">
      <span className={`flex items-center gap-2.5 text-sm transition-opacity duration-150 ease-[cubic-bezier(0.2,0,0,1)] ${shown ? "opacity-100" : "pointer-events-none opacity-0"}`}>
        <span className="font-semibold">{symbol}</span>
        {quote && (
          <>
            <span className="num font-medium">{fmtPrice(quote.price, lang)}</span>
            <Change pct={quote.changePercent} className="text-ui" />
          </>
        )}
      </span>
    </div>
  );
}

function StockHeader({
  tab,
  identity,
  quote,
  quoteFetchedAt,
  priceIssue,
  source,
  profile,
  goTo,
}: {
  tab: Tab;
  identity: StockIdentity;
  quote: Quote | null;
  quoteFetchedAt: string | null;
  priceIssue: DataIssue | null;
  source: DataSource;
  profile: Promise<Result<Profile>>;
  goTo: (t: Tab, view?: string) => void;
}) {
  const { t, lang } = useI18n();
  return (
    <section aria-labelledby="stock-title" className="pt-1">
      {/* Phones: the name gets the full width and the actions drop to their own row. */}
      <div className="flex flex-wrap items-start gap-3 sm:flex-nowrap">
        <Suspense fallback={<Initial symbol={identity.symbol} />}>
          <Logo profile={profile} symbol={identity.symbol} />
        </Suspense>
        <div className="min-w-0 flex-1">
          <h1 id="stock-title" className="text-xl sm:text-2xl font-semibold tracking-[-0.015em] leading-tight line-clamp-2 break-words">
            {identity.name}
          </h1>
          <p className="mt-1 flex flex-wrap items-center gap-x-1.5 text-sm text-muted-foreground">
            <span className="font-semibold tracking-[0.01em] text-fg">{identity.symbol}</span>
            {identity.exchange && (
              <>
                <Dot />
                <span>{identity.exchange === CRYPTO_EXCHANGE ? t.crypto.label : identity.exchange}</span>
              </>
            )}
            <Suspense fallback={null}>
              <Sector profile={profile} />
            </Suspense>
          </p>
        </div>
        {/* Phones: the thesis button fills the row and the other two are icons. */}
        <div className="flex w-full shrink-0 items-center gap-2 sm:w-auto">
          <ThesisButton symbol={identity.symbol} onOpen={() => goTo("research")} quiet={tab === "research"} className="flex-1 sm:order-last sm:flex-none" />
          {/* Work this company on a canvas: its own if there is one, else a new one. */}
          <Link
            href={`/canvas?s=${encodeURIComponent(identity.symbol)}`}
            className={buttonClass("secondary", true, "max-sm:w-11 max-sm:!px-0")}
            title={t.stock.canvasTitle}
          >
            <CanvasIcon size={16} />
            <span className="max-sm:sr-only">{t.stock.canvas}</span>
          </Link>
          <WatchButton symbol={identity.symbol} inHeader className="max-sm:w-11 max-sm:!px-0" />
        </div>
      </div>
      {quote ? (
        <>
          <div className="mt-4 flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <p className="figure text-display sm:text-figure" data-quote>{fmtPrice(quote.price, lang)}</p>
            <p className="flex items-center gap-2">
              <Change value={quote.change} pct={quote.changePercent} className="text-body font-semibold" />
              <span className="text-xs text-muted-foreground">{t.ux.vsPrevClose}</span>
            </p>
          </div>
          {quote.basis ? (
            // Not live: say which price this is and why, in words, before anything else.
            <p className="mt-2 flex items-start gap-1.5 text-xs text-muted-foreground" data-price-basis={quote.basis}>
              <ClockIcon size={14} className="mt-px text-warn" />
              <span>
                {quote.basis === "close"
                  ? fill(t.stock.priceClose, { d: fmtDate(quote.asOf ?? "", lang) })
                  : fill(t.stock.priceStored, { d: fmtAsOf(quoteFetchedAt ?? quote.asOf, lang) })}
                {priceIssue && ` ${t.stock.priceWhy[priceIssue]}`}
              </span>
            </p>
          ) : (
            <Provenance source={source} asOf={quote.asOf ?? quoteFetchedAt ?? undefined} className="mt-2" />
          )}
        </>
      ) : (
        <div className="mt-3 rounded-lg bg-panel-2 px-3 py-2.5 text-sm" data-price-basis="none">
          <p className="font-medium">{t.stock.priceMissing}</p>
          <p className="mt-0.5 text-ui text-muted-foreground">
            {priceIssue && `${t.stock.priceWhy[priceIssue]} `}
            {t.stock.priceMissingHint}{" "}
            <button type="button" className="link" onClick={() => {
                goTo("overview");
                requestAnimationFrame(() => document.getElementById("price")?.scrollIntoView({ behavior: "smooth", block: "start" }));
              }}>
              {t.stock.openLiveChart}
            </button>
          </p>
        </div>
      )}
      {quote && <KeyFacts quote={quote} />}
      {!isCrypto(identity.symbol) && <NextEarnings symbol={identity.symbol} />}
      <FairValueLine symbol={identity.symbol} price={quote?.price ?? null} onOpen={() => goTo("research")} />
    </section>
  );
}

/** The company's mark when the provider has no logo: its first letter on a quiet tile. */
function Initial({ symbol }: { symbol: string }) {
  return (
    <span className="grid h-11 w-11 shrink-0 place-items-center rounded-lg border border-line bg-panel-2 text-body font-semibold text-muted-foreground" aria-hidden="true">
      {symbol[0]}
    </span>
  );
}

const Dot = () => (
  <span aria-hidden="true" className="text-line-strong">
    ·
  </span>
);

function Logo({ profile, symbol }: { profile: Promise<Result<Profile>>; symbol: string }) {
  const p = use(profile);
  const [broken, setBroken] = useState(false);
  const src = p.ok ? p.data.image : undefined;
  if (!src || broken) return <Initial symbol={symbol} />;
  return (
    // Logos come from the data provider's CDN; a plain lazy <img> with fixed size avoids an
    // open image proxy and any layout shift. A broken logo falls back to the empty tile.
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="" width={44} height={44} loading="lazy" decoding="async" onError={() => setBroken(true)} className="h-11 w-11 shrink-0 rounded-lg border border-line bg-white object-contain p-1.5" />
  );
}

function Sector({ profile }: { profile: Promise<Result<Profile>> }) {
  const p = use(profile);
  return p.ok && p.data.sector ? (
    <>
      <Dot />
      <span>{p.data.sector}</span>
    </>
  ) : null;
}

/**
 * The company's size, where today's price sits in its 52-week range, and today's volume: one
 * strip under the price, the facts separated by hairlines.
 */
function KeyFacts({ quote: q }: { quote: Quote }) {
  const { t, lang } = useI18n();
  const facts: [string, React.ReactNode][] = [];
  if (q.marketCap !== undefined) facts.push([t.stock.marketCap, `$${fmtBig(q.marketCap, lang)}`]);
  if (q.yearLow !== undefined && q.yearHigh !== undefined) facts.push([t.stock.yearRange, <YearRange key="r" low={q.yearLow} high={q.yearHigh} price={q.price} />]);
  if (q.volume !== undefined) facts.push([t.stock.volume, fmtBig(q.volume, lang)]);
  if (!facts.length) return null;
  return (
    <dl className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-sm">
      {facts.map(([k, v], i) => (
        <div key={k} className={`flex items-center gap-2 ${i ? "sm:border-l sm:border-line sm:pl-5" : ""}`}>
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

// ---- Overview ------------------------------------------------------------------------------
// One screen: the price, the verdict, the latest quarter and your own thesis. Everything else
// lives one tab away.

function Overview({
  identity,
  quote,
  goTo,
}: {
  identity: StockIdentity;
  quote: Quote | null;
  goTo: (t: Tab, view?: string) => void;
}) {
  return (
    // Phones: highlights → your thesis (once written) → chart → quarter.
    <div className="flex flex-col gap-4 lg:grid lg:grid-cols-3 lg:items-start">
      <div className="max-lg:contents lg:col-span-2 lg:space-y-4 min-w-0">
        <div className="order-3 min-w-0 scroll-mt-[calc(var(--app-header,57px)+3.5rem)]" id="price">
          <StockChart symbol={identity.symbol} exchange={identity.exchange} />
        </div>
        <div className="order-4 min-w-0">
          <QuarterCard symbol={identity.symbol} />
          <ExplainPanel symbol={identity.symbol} />
        </div>
      </div>
      <div className="max-lg:contents lg:space-y-4 min-w-0">
        <div className="order-1">
          <Section fallback={<HighlightsCardSkeleton />}>
            <DeepI18n>
              <HighlightsCard symbol={identity.symbol} onOpen={() => goTo("business", "highlights")} />
            </DeepI18n>
          </Section>
        </div>
        <div className="order-2 empty:hidden">
          <ResearchCard symbol={identity.symbol} price={quote?.price ?? null} onOpen={() => goTo("research")} />
        </div>
      </div>
    </div>
  );
}

// ---- Company -----------------------------------------------------------------------------

function About({ profile }: { profile: Promise<Result<Profile>> }) {
  const { t, lang } = useI18n();
  const p = use(profile);
  if (!p.ok) {
    return (
      <Panel bare title={t.stock.about}>
        <IssueNote issue={p.error} />
      </Panel>
    );
  }
  const d = p.data;
  return (
    <Panel bare title={t.stock.about}>
      {d.description && <p className="max-w-[72ch] text-body leading-7 line-clamp-4">{d.description}</p>}
      <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-sm">
        {d.industry && (
          <div className="flex gap-1.5">
            <dt className="text-muted-foreground">{t.stock.industry}</dt>
            <dd>{d.industry}</dd>
          </div>
        )}
        {d.ceo && (
          <div className="flex gap-1.5">
            <dt className="text-muted-foreground">{t.stock.ceo}</dt>
            <dd>{d.ceo}</dd>
          </div>
        )}
        {d.employees !== undefined && (
          <div className="flex gap-1.5">
            <dt className="text-muted-foreground">{t.stock.employees}</dt>
            <dd className="num">{fmtNum(d.employees, lang, 0)}</dd>
          </div>
        )}
        {d.website && (
          <div className="flex min-w-0 gap-1.5">
            <dt className="text-muted-foreground">{t.stock.website}</dt>
            <dd className="min-w-0">
              <a className="inline-flex items-center gap-1 link break-all" href={d.website} target="_blank" rel="noopener noreferrer">
                {d.website.replace(/^https?:\/\//, "")}
                <ExternalIcon size={14} />
              </a>
            </dd>
          </div>
        )}
      </dl>
      {d.description && d.description.length > 400 && (
        <details className="mt-2 text-sm">
          <summary className="cursor-pointer link text-xs inline-flex items-center min-h-11 sm:min-h-8">{t.ux.readDescription}</summary>
          <p className="mt-2 leading-relaxed text-muted-foreground">{d.description}</p>
        </details>
      )}
    </Panel>
  );
}
