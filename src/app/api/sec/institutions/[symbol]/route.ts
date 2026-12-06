import { NextResponse } from "next/server";
import { normalizeSymbol } from "@/lib/data";
import { getInstitutions } from "@/lib/institutionsData";
import { institutionsDb } from "@/lib/institutionsSample";
import { issueStatus } from "@/lib/types";

/** A company's institutional holders from the SEC's 13F data sets (public data, outside the beta gate). */
export async function GET(_req: Request, { params }: { params: Promise<{ symbol: string }> }) {
  const symbol = normalizeSymbol((await params).symbol);
  if (!symbol) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  const result = await getInstitutions(symbol, institutionsDb);
  // The data changes once a day at most (the job): a few hours at the edge is fine.
  return NextResponse.json(result, {
    status: result.ok ? 200 : issueStatus(result.error),
    headers: { "Cache-Control": result.ok ? "public, s-maxage=3600, stale-while-revalidate=21600" : "no-store" },
  });
}
