import { NextResponse } from "next/server";
import { normalizeSymbol } from "@/lib/data";
import { buildWatch } from "@/lib/filingWatchData";
import { issueStatus } from "@/lib/types";

// Reading a report's text (and the one before it) can take a while the first time.
export const maxDuration = 60;

/** A company's filing watch: its reports, red flags and comparisons (SEC data, outside the beta gate). */
export async function GET(_req: Request, { params }: { params: Promise<{ symbol: string }> }) {
  const symbol = normalizeSymbol((await params).symbol);
  if (!symbol) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  // The newest report's text is read now if nobody has yet; older ones by the job.
  const result = await buildWatch(symbol, { readText: 1, deadline: Date.now() + 25_000 });
  return NextResponse.json(result, {
    status: result.ok ? 200 : issueStatus(result.error),
    headers: { "Cache-Control": result.ok ? "public, s-maxage=900, stale-while-revalidate=3600" : "no-store" },
  });
}
