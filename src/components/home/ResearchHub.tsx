"use client";

import Link from "next/link";
import { fill, useI18n } from "@/lib/i18n";
import { fmtAsOf } from "@/lib/format";
import type { CanvasDoc } from "@/lib/canvas";
import { symbolsOf, useCanvasesByDate } from "@/lib/canvasClient";
import { useNotes } from "@/lib/researchClient";
import { isWatched } from "@/lib/thesis";
import { useHydrated } from "@/lib/watchlist";
import { RecentlyViewed } from "./Lists";
import { ThesisAlerts } from "./ThesisAlerts";
import PushSettings from "../PushSettings";
import TickerSearch from "../TickerSearch";
import { CanvasIcon, PlusIcon } from "../icons";
import { Skeleton, buttonClass } from "../ui";


/**
 * The home page: your research. Search first (the one action that starts everything), then your
 * companies (theses, holdings and the ones you follow, each with what to know next; `companies`
 * comes from the server, which streams its prices in), then today beside them (the market line
 * and your companies' moves and results soon) and your canvases. No popular stocks or market
 * tiles beyond SPY and QQQ: this page is yours.
 */
export default function ResearchHub({
  companies,
  today = null,
  alertsHeight = 0,
  pushOn = false,
}: {
  companies: React.ReactNode;
  /** The market line, your movers and results soon (nothing without companies). */
  today?: React.ReactNode;
  alertsHeight?: number;
  pushOn?: boolean;
}) {
  const { t } = useI18n();
  const H = t.hub;
  const hydrated = useHydrated();
  const sorted = useCanvasesByDate();

  return (
    <div className="space-y-10 pt-2 sm:pt-6">
      <section aria-labelledby="hub-title" className="max-w-2xl">
        <h1 id="hub-title" className="page-title">
          {H.title}
        </h1>
        <p className="mt-2 max-w-[60ch] text-body leading-relaxed text-muted-foreground">{H.intro}</p>
        <div className="mt-5">
          <TickerSearch large />
        </div>
        <RecentlyViewed />
      </section>

      <ThesisAlerts title={H.alertsTitle} reserve={alertsHeight} />

      <div className="grid gap-10 lg:grid-cols-3 lg:gap-12">
        <section aria-labelledby="hub-companies" className="min-w-0 lg:col-span-2">
          {/* Same height as the canvases title row (it has a button), so both titles line up. */}
          <div className="flex min-h-9 items-center">
            <h2 id="hub-companies" className="section-title">{H.companiesTitle}</h2>
          </div>
          {companies}
        </section>

        <div className="min-w-0 space-y-10">
          {today}
          <section aria-labelledby="hub-canvases">
            <div className="flex items-center justify-between gap-3">
              <h2 id="hub-canvases" className="section-title">{H.canvasesTitle}</h2>
              <Link href="/canvas?new=1" prefetch={false} className={buttonClass("secondary", true)}>
                <PlusIcon size={15} />
                {H.newCanvas}
              </Link>
            </div>
            {!hydrated ? (
              <Skeleton className="mt-3 h-24" />
            ) : sorted.length === 0 ? (
              <p className="mt-3 max-w-[60ch] text-sm leading-relaxed text-muted-foreground">{H.canvasesEmpty}</p>
            ) : (
              <ul className="mt-2 divide-y divide-line border-y border-line">
                {sorted.map((c) => (
                  <CanvasRow key={c.id} canvas={c} />
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>

      <AlertChannels pushOn={pushOn} />
      <p className="text-xs text-muted-foreground">{t.research.disclaimer}</p>
    </div>
  );
}

function CanvasRow({ canvas }: { canvas: CanvasDoc }) {
  const { t, lang } = useI18n();
  const H = t.hub;
  const syms = symbolsOf(canvas);
  const n = canvas.widgets.length;
  return (
    <li>
      <Link href={`/canvas?c=${encodeURIComponent(canvas.id)}`} prefetch={false} data-nav-item className="-mx-2 flex min-h-11 items-start gap-3 rounded-lg px-2 py-3 hover:bg-panel-2">
        <CanvasIcon size={16} className="mt-0.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{canvas.name}</span>
          <span className="num mt-0.5 block truncate text-xs text-muted-foreground">
            {[syms.slice(0, 4).join(" · "), n === 1 ? H.windowsOne : fill(H.windows, { n }), fmtAsOf(canvas.updatedAt, lang)].filter(Boolean).join(" — ")}
          </span>
        </span>
      </Link>
    </li>
  );
}

/**
 * Where alerts reach you: only once something is being watched (a new reader has nothing to be
 * alerted about). The setup panel until this device gets alerts; then one line and a sheet.
 */
function AlertChannels({ pushOn }: { pushOn: boolean }) {
  const { state } = useNotes();
  const watching = state.status === "ok" && state.data.some(isWatched);
  return watching ? <PushSettings variant="hub" knownOn={pushOn} /> : null;
}
