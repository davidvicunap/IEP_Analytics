import { NextResponse } from "next/server";
import { normalizeSymbol } from "@/lib/data";
import { getSegmentHistory } from "@/lib/segmentsData";
import { issueStatus } from "@/lib/types";

// Each request reads new reports for a few seconds and answers with what it has.
export const maxDuration = 60;

/** A company's segments, regions and product lines for ten years, by year and by quarter (SEC data, outside the beta gate). */
export async function GET(_req: Request, { params }: { params: Promise<{ symbol: string }> }) {
  const symbol = normalizeSymbol((await params).symbol);
  if (!symbol) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  const result = await getSegmentHistory(symbol);
  // While there are reports to read, the next request has more: nobody keeps this answer.
  const whole = result.ok && result.data.pending === 0;
  return NextResponse.json(result, {
    status: result.ok ? 200 : issueStatus(result.error),
    headers: { "Cache-Control": whole ? "public, s-maxage=3600, stale-while-revalidate=86400" : "no-store" },
  });
}
