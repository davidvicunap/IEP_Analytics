import { NextResponse } from "next/server";
import { normalizeSymbol } from "@/lib/data";
import { getConditionSummaries } from "@/lib/conditionData";
import { batchSymbols } from "@/lib/snapshotShared";
import { issueStatus } from "@/lib/types";

export const maxDuration = 30;

/** Several companies' condition scores at once (`?s=MSFT,KO,…`): headline and parts (public SEC data). */
export async function GET(req: Request) {
  const symbols = batchSymbols(new URL(req.url).searchParams.get("s"), normalizeSymbol);
  if (!symbols) return NextResponse.json({ ok: false, error: "not_found" }, { status: 400 });
  const result = await getConditionSummaries(symbols);
  const status = result.ok ? 200 : issueStatus(result.error);
  return NextResponse.json(result, {
    status,
    headers: result.ok ? { "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400" } : { "Cache-Control": "no-store" },
  });
}
