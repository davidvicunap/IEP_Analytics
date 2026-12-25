import { cookies } from "next/headers";
import Desk from "@/components/desk/Desk";
import { PANEL_COOKIE } from "@/lib/deskCookies";
import { followedFromCookie } from "@/lib/hubCookies";
import { hubSeeds } from "@/lib/hubSeed";
import { SeedProvider } from "@/lib/seed";

/**
 * The desk's frame, above the company's page: it stays while the company changes. The list is
 * read with the page (your notebooks and trades, and this browser's followed list), so it's in
 * the first paint. No Suspense here: an unknown ticker must still answer 404 (see [ticker]/page).
 */
export default async function StockLayout({ children }: { children: React.ReactNode }) {
  const jar = await cookies();
  const seeds = await hubSeeds(jar);
  return (
    <SeedProvider seeds={seeds}>
      <Desk initialFollowed={followedFromCookie(jar)} initialPanel={jar.get(PANEL_COOKIE)?.value !== "0"}>
        {children}
      </Desk>
    </SeedProvider>
  );
}
