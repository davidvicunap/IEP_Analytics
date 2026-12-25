import { cookies } from "next/headers";
import { Suspense } from "react";
import Companies from "@/components/home/Companies";
import ResearchHub from "@/components/home/ResearchHub";
import Today from "@/components/home/Today";
import { NOTES_URL, TRADES_URL } from "@/lib/apiUrls";
import { hubSymbols } from "@/lib/companies";
import { BENCHMARKS } from "@/lib/dashboard";
import { followedFromCookie, pushWasOn, reservedAlertsHeight } from "@/lib/hubCookies";
import { hubQuotes, hubSeeds } from "@/lib/hubSeed";
import type { QuoteSeed } from "@/lib/seed";
import type { ResearchNote } from "@/lib/research";
import { QuoteSeedProvider, SeedProvider } from "@/lib/seed";
import type { Trade } from "@/lib/trades";

/**
 * Home: your research (theses with your holdings). The server reads your
 * notebooks and trades first, and this browser's remembered layout (the followed list, the
 * alerts box's height, whether alerts are on), so the page doesn't change shape once it's on
 * screen. Prices stream in: the list goes out at once without them, and the same list with
 * them follows in the same response (capped, see hubQuotes). Today, beside the list, reads the
 * same prices.
 */
export default async function Home() {
  const jar = await cookies();
  const seeds = await hubSeeds(jar);
  const followed = followedFromCookie(jar);
  const notes = seeds[NOTES_URL]?.ok ? (seeds[NOTES_URL].data as ResearchNote[]) : null;
  const trades = seeds[TRADES_URL]?.ok ? (seeds[TRADES_URL].data as Trade[]) : [];
  // Prices for the rows the server knows (notebooks read; without the followed list's cookie, a
  // first visit, its rows come once the page is live and ask for their own).
  const symbols = notes ? hubSymbols({ notes, trades, followed: followed ?? [] }) : [];
  // SPY and QQQ come in the same read: Today's market line and the summary's comparison.
  const quotes = symbols.length > 0 ? hubQuotes([...new Set([...symbols, ...BENCHMARKS])]) : null;
  const companies = <Companies initialFollowed={followed} />;
  const today = <Today initialFollowed={followed} />;
  return (
    <SeedProvider seeds={seeds}>
      <ResearchHub
        companies={
          quotes ? (
            <Suspense fallback={companies}>
              <Priced quotes={quotes}>{companies}</Priced>
            </Suspense>
          ) : (
            companies
          )
        }
        today={
          quotes ? (
            <Suspense fallback={today}>
              <Priced quotes={quotes}>{today}</Priced>
            </Suspense>
          ) : (
            today
          )
        }
        initialFollowed={followed}
        alertsHeight={reservedAlertsHeight(jar)}
        pushOn={pushWasOn(jar)}
      />
    </SeedProvider>
  );
}

/** Its children with the prices read once for the page (both views wait on the same read). */
async function Priced({ quotes, children }: { quotes: Promise<QuoteSeed | null>; children: React.ReactNode }) {
  return <QuoteSeedProvider seed={await quotes}>{children}</QuoteSeedProvider>;
}
