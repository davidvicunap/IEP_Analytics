import { NextResponse } from "next/server";
import { normalizeSymbol } from "@/lib/data";
import { getSnapshot } from "@/lib/snapshot";
import { settled } from "@/lib/snapshotShared";
import { issueStatus } from "@/lib/types";

export const maxDuration = 30;

/** One row of the hub's companies list: latest report, this week's filings, next results (public SEC data). */
export async function GET(_req: Request, { params }: { params: Promise<{ symbol: string }> }) {
  const symbol = normalizeSymbol((await params).symbol);
  if (!symbol) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  const result = await getSnapshot(symbol);
  const status = result.ok ? 200 : issueStatus(result.error);
  // A failed filings read is asked for again next time; an answer is shared through the CDN.
  const cacheable = result.ok && settled(result.data);
  return NextResponse.json(result, {
    status,
    headers: { "Cache-Control": cacheable ? "public, s-maxage=1800, stale-while-revalidate=3600" : "no-store" },
  });
}
