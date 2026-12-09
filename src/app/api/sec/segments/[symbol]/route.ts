import { NextResponse } from "next/server";
import { normalizeSymbol } from "@/lib/data";
import { getSegments } from "@/lib/segmentsData";
import { issueStatus } from "@/lib/types";

// The first read of a 10-K's XBRL (about half a megabyte compressed) can take a few seconds.
export const maxDuration = 60;

/** A company's latest 10-K by segment, region and product line (SEC data, outside the beta gate). */
export async function GET(_req: Request, { params }: { params: Promise<{ symbol: string }> }) {
  const symbol = normalizeSymbol((await params).symbol);
  if (!symbol) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  const result = await getSegments(symbol);
  return NextResponse.json(result, {
    status: result.ok ? 200 : issueStatus(result.error),
    headers: { "Cache-Control": result.ok ? "public, s-maxage=3600, stale-while-revalidate=86400" : "no-store" },
  });
}
