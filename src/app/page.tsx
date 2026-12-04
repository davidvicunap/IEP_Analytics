import { cookies } from "next/headers";
import { Suspense } from "react";
import Companies from "@/components/home/Companies";
import ResearchHub from "@/components/home/ResearchHub";
import { NOTES_URL, TRADES_URL } from "@/lib/apiUrls";
import { hubSymbols } from "@/lib/companies";
import { followedFromCookie, pushWasOn, reservedAlertsHeight } from "@/lib/hubCookies";
import { hubQuotes, hubSeeds } from "@/lib/hubSeed";
import type { ResearchNote } from "@/lib/research";
import { QuoteSeedProvider, SeedProvider } from "@/lib/seed";
import type { Trade } from "@/lib/trades";

/**
 * Home: your research (theses with your holdings, and canvases). The server reads your
 * notebooks and trades first, and this browser's remembered layout (the followed list, the
 * alerts box's height, whether alerts are on), so the page doesn't change shape once it's on
 * screen. Prices stream in: the list goes out at once without them, and the same list with
 * them follows in the same response (capped, see hubQuotes).
 */
export default async function Home() {
  const jar = await cookies();
  const seeds = await hubSeeds(jar);
  const followed = followedFromCookie(jar);
  const notes = seeds[NOTES_URL]?.ok ? (seeds[NOTES_URL].data as ResearchNote[]) : null;
  const trades = seeds[TRADES_URL]?.ok ? (seeds[TRADES_URL].data as Trade[]) : [];
  // Prices only when the server knows the whole list (notebooks read, followed list known).
  const symbols = notes && followed !== null ? hubSymbols({ notes, trades, followed }) : [];
  const companies = <Companies initialFollowed={followed} />;
  return (
    <SeedProvider seeds={seeds}>
      <ResearchHub
        companies={
          symbols.length > 0 ? (
            <Suspense fallback={companies}>
              <PricedCompanies symbols={symbols} followed={followed} />
            </Suspense>
          ) : (
            companies
          )
        }
        alertsHeight={reservedAlertsHeight(jar)}
        pushOn={pushWasOn(jar)}
      />
    </SeedProvider>
  );
}

async function PricedCompanies({ symbols, followed }: { symbols: string[]; followed: string[] | null }) {
  const quotes = await hubQuotes(symbols);
  return (
    <QuoteSeedProvider seed={quotes}>
      <Companies initialFollowed={followed} />
    </QuoteSeedProvider>
  );
}
