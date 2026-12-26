"use client";

// The company in one line: name, price, the four views. Everything it used to say above the
// first figure (size, range, next results, your fair value) is in the Chart view, under the chart.
import { listsFilings, TABS, type DeskState, type Tab } from "@/lib/desk";
import { fmtAsOf, fmtDate, fmtPrice } from "@/lib/format";
import { useI18n, fill } from "@/lib/i18n";
import { TAB_EVENT } from "@/lib/shortcuts";
import type { StockIdentity } from "@/lib/data";
import type { DataSource, Quote } from "@/lib/types";
import { useEffect, useRef } from "react";
import { ClockIcon, PanelIcon } from "../icons";
import { Change, WatchButton } from "../ui";
import { useDesk } from "./DeskContext";
import type { DeskActions } from "./useDeskState";

export default function DeskBar({
  identity,
  quote,
  quoteFetchedAt,
  source,
  state,
  go,
  onList,
}: {
  identity: StockIdentity;
  quote: Quote | null;
  quoteFetchedAt: string | null;
  source: DataSource;
  state: DeskState;
  go: DeskActions;
  /** Shows the list of filings where the panel is a sheet. */
  onList: () => void;
}) {
  const { t } = useI18n();
  const D = t.desk;
  const { panel, setPanel } = useDesk();
  // A figure or a report open shows the panel even when the list is hidden; hiding it closes both.
  const something = state.line !== null || state.doc !== null;
  // The full list of filings is already the page: nothing to show beside it until one is opened.
  const listed = listsFilings(state) && !something;
  const shown = something || (panel && !listed);
  const togglePanel = () => {
    if (something) go.close();
    setPanel(!shown);
  };
  const tabs = useRef<(HTMLAnchorElement | null)[]>([]);
  const top = useRef<HTMLDivElement>(null);

  // Another view starts at its top: the page goes back up to the bar if it had scrolled past it.
  const choose = (k: Tab) => {
    go.tab(k);
    const header = document.querySelector("header")?.getBoundingClientRect().bottom ?? 0;
    if (top.current && top.current.getBoundingClientRect().top < header) top.current.scrollIntoView({ block: "start" });
  };
  // 1–4 anywhere on the page (Shortcuts): that view, with the focus on it so its name is read out.
  useEffect(() => {
    const onTab = (e: Event) => {
      const i = (e as CustomEvent<number>).detail;
      if (!TABS[i]) return;
      e.preventDefault();
      choose(TABS[i]);
      tabs.current[i]?.focus({ preventScroll: true });
    };
    window.addEventListener(TAB_EVENT, onTab);
    return () => window.removeEventListener(TAB_EVENT, onTab);
  });

  const toggle = "h-11 w-11 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground sm:h-9 sm:w-9";
  return (
    <>
      <div ref={top} aria-hidden="true" className="scroll-mt-[var(--app-header,57px)]" />
      {/* Wide: one line that stays in view. Phones: the name and price scroll away, the views stay. */}
      <div className="contents md:sticky md:top-[var(--app-header,57px)] md:z-20 md:flex md:h-13 md:items-stretch md:gap-4 md:border-b md:border-border md:bg-background md:pl-6 md:pr-3">
        <div className="flex min-w-0 items-center gap-3 px-4 md:flex-1 md:px-0">
          <div className="min-w-0 flex-1 md:flex-initial">
            <h1 id="stock-title" className="truncate text-lg font-semibold leading-6 tracking-[-0.015em]" title={identity.name}>
              {identity.name}
            </h1>
            <p className="truncate text-2xs text-muted-foreground">
              <span className="font-semibold text-foreground">{identity.symbol}</span>
              {identity.exchange && ` · ${identity.exchange}`}
            </p>
          </div>
          <Price quote={quote} fetchedAt={quoteFetchedAt} source={source} />
          <WatchButton symbol={identity.symbol} iconOnly className="-mr-2 md:mr-0" />
        </div>
        <div className="flex items-stretch border-b border-border bg-background pl-2 pr-1 max-md:sticky max-md:top-[var(--app-header,57px)] max-md:z-20 md:border-0 md:p-0">
          <nav aria-label={fill(D.viewsOf, { s: identity.symbol })} className="flex min-w-0 flex-1">
            {TABS.map((k, i) => (
              <a
                key={k}
                ref={(el) => {
                  tabs.current[i] = el;
                }}
                href={go.href(k)}
                aria-current={state.tab === k ? "page" : undefined}
                aria-keyshortcuts={String(i + 1)}
                onClick={(e) => {
                  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                  e.preventDefault();
                  choose(k);
                }}
                className="relative flex h-11 items-center whitespace-nowrap px-2.5 text-sm font-medium text-muted-foreground transition-colors -outline-offset-2 hover:text-foreground aria-[current]:text-foreground aria-[current]:after:absolute aria-[current]:after:inset-x-2.5 aria-[current]:after:-bottom-px aria-[current]:after:h-0.5 aria-[current]:after:bg-foreground md:h-full lg:px-3 lg:aria-[current]:after:inset-x-3"
              >
                {D.tabs[k]}
              </a>
            ))}
          </nav>
          {/* Wide screens: the panel beside the page. Below that, the same button opens it as a sheet. */}
          <span className={`flex items-center ${listed ? "invisible" : ""}`}>
            <button type="button" aria-expanded={shown} aria-label={shown ? D.panel.hide : D.panel.show} title={shown ? D.panel.hide : D.panel.show} onClick={togglePanel} className={`${toggle} hidden xl:grid`}>
              <PanelIcon size={18} />
            </button>
            <button type="button" aria-haspopup="dialog" aria-label={D.panel.show} title={D.panel.show} onClick={onList} className={`${toggle} grid xl:hidden`}>
              <PanelIcon size={18} />
            </button>
          </span>
        </div>
      </div>
    </>
  );
}

/** The price, the day's change, and which price it is: live with its source and time, or a close or a stored one. */
function Price({ quote, fetchedAt, source }: { quote: Quote | null; fetchedAt: string | null; source: DataSource }) {
  const { t, lang } = useI18n();
  const D = t.desk;
  if (!quote)
    return (
      <p className="shrink-0 text-right text-xs text-muted-foreground md:text-left" data-price-basis="none">
        {t.stock.priceMissing}
      </p>
    );
  const asOf = quote.asOf ?? fetchedAt ?? undefined;
  return (
    <div className="shrink-0 text-right md:border-l md:border-border md:pl-3 md:text-left">
      <p className="flex items-baseline justify-end gap-2 leading-6 md:justify-start">
        <span className="num text-lg font-semibold tracking-[-0.015em]" data-quote>
          {fmtPrice(quote.price, lang)}
        </span>
        <Change pct={quote.changePercent} className="text-ui" />
      </p>
      <p className="flex items-center justify-end gap-1 whitespace-nowrap text-2xs text-muted-foreground md:justify-start" data-price-basis={quote.basis}>
        {quote.basis ? (
          <>
            <ClockIcon size={12} className="text-warn" />
            {quote.basis === "close" ? fill(D.close, { d: fmtDate(quote.asOf ?? "", lang) }) : fill(D.stored, { d: fmtAsOf(fetchedAt ?? quote.asOf, lang) })}
          </>
        ) : (
          <>
            <span title={source === "DEMO" ? t.data.demoSource : "Financial Modeling Prep"}>
              {source === "DEMO" ? D.demoSource : "FMP"} ·
            </span>
            {asOf && <time dateTime={asOf}>{fmtAsOf(asOf, lang)}</time>}
          </>
        )}
      </p>
    </div>
  );
}
