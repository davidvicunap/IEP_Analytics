import { NextResponse } from "next/server";
import { normalizeSymbol } from "@/lib/data";
import { getCondition } from "@/lib/conditionData";
import { issueStatus } from "@/lib/types";

export const maxDuration = 30;

/** The condition score within the SEC industry, with every part's evidence (public SEC data, outside the beta gate). */
export async function GET(_req: Request, { params }: { params: Promise<{ symbol: string }> }) {
  const symbol = normalizeSymbol((await params).symbol);
  if (!symbol) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  const result = await getCondition(symbol);
  const status = result.ok ? 200 : issueStatus(result.error);
  return NextResponse.json(result, {
    status,
    headers: result.ok ? { "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400" } : { "Cache-Control": "no-store" },
  });
}
