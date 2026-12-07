"use client";

import { useI18n } from "@/lib/i18n";
import { useNotes } from "@/lib/researchClient";
import { isWatched } from "@/lib/thesis";
import { RecentlyViewed } from "./Lists";
import { ThesisAlerts } from "./ThesisAlerts";
import PushSettings from "../PushSettings";
import TickerSearch from "../TickerSearch";

/**
 * The home page: your research. Search first (the one action that starts everything), then your
 * companies (theses, holdings and the ones you follow, each with what to know next; `companies`
 * comes from the server, which streams its prices in), then today beside them (the market line
 * and your companies' moves and results soon). No popular stocks or market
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
          <div className="flex min-h-9 items-center">
            <h2 id="hub-companies" className="section-title">{H.companiesTitle}</h2>
          </div>
          {companies}
        </section>

        <div className="min-w-0 space-y-10">
          {today}
        </div>
      </div>

      <AlertChannels pushOn={pushOn} />
      <p className="text-xs text-muted-foreground">{t.research.disclaimer}</p>
    </div>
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
