import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { preload } from "react-dom";
import { dataSource, getStockPage, normalizeSymbol } from "@/lib/data";
import StockView from "@/components/StockView";
import DataUnavailable from "@/components/DataUnavailable";
import { readDesk } from "@/lib/desk";
import { SeedProvider } from "@/lib/seed";
import { stockSeeds } from "@/lib/stockSeed";

type Props = { params: Promise<{ ticker: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const symbol = normalizeSymbol((await params).ticker);
  return { title: symbol ?? "—" };
}

export default async function StockPage({ params, searchParams }: Props) {
  const symbol = normalizeSymbol((await params).ticker);
  if (!symbol) notFound();

  // Resolved before anything streams, so an unknown ticker gets a real HTTP 404. Keep this
  // above any Suspense/loading boundary: once streaming starts the status is 200.
  // A company FMP can't price (not in the plan, quota used up) still opens from the SEC
  // list, with a stored price, its last close, or none (see getStockPage).
  const page = await getStockPage(symbol);
  if (page.kind === "not_found") notFound();
  if (page.kind === "unavailable") return <DataUnavailable issue={page.issue} symbol={symbol} />;

  // The Chart view's earnings line is read with the page (cached, capped) so it's in the first
  // paint; read only once the company is known, so a mistyped ticker costs no provider call, and
  // not for the other views, so moving through companies in Numbers costs one quote each.
  const query = await searchParams;
  const onChart = readDesk(new URLSearchParams(Object.entries(query).flatMap(([k, v]) => (typeof v === "string" ? [[k, v]] : []))).toString()).tab === "chart";
  // The chart asks for the same address once its code runs: asking with the page saves that wait
  // on a slow phone. One request either way.
  if (onChart) preload(`/api/history/${encodeURIComponent(symbol)}`, { as: "fetch", crossOrigin: "anonymous" });
  const seeds = onChart ? await stockSeeds(symbol) : {};
  return (
    <SeedProvider seeds={seeds}>
      <StockView identity={page.identity} quote={page.quote} quoteFetchedAt={page.fetchedAt} priceIssue={page.priceIssue} source={dataSource()} />
    </SeedProvider>
  );
}
