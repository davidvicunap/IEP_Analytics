import { NextResponse } from "next/server";
import { normalizeSymbol } from "@/lib/data";
import { getSnapshots } from "@/lib/snapshot";
import { secFetchedAt } from "@/lib/secSample";
import { batchSettled, batchSymbols } from "@/lib/snapshotShared";

export const maxDuration = 30;

/**
 * The hub's companies list in one request: each row's latest report, this week's filings and
 * next results (public SEC data). `?s=MSFT,KO,…`, at most MAX_SNAPSHOT_BATCH symbols. Each
 * symbol carries its own answer; the CDN keeps the batch only when every row answered.
 */
export async function GET(req: Request) {
  const symbols = batchSymbols(new URL(req.url).searchParams.get("s"), normalizeSymbol);
  if (!symbols) return NextResponse.json({ ok: false, error: "not_found" }, { status: 400 });
  const batch = await getSnapshots(symbols);
  return NextResponse.json(
    { ok: true, data: batch, fetchedAt: secFetchedAt() },
    { headers: { "Cache-Control": batchSettled(batch) ? "public, s-maxage=1800, stale-while-revalidate=3600" : "no-store" } },
  );
}
