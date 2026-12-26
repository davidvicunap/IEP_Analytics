import { NextResponse } from "next/server";
import { normalizeSymbol } from "@/lib/data";
import { readDocName } from "@/lib/filingDoc";
import { getRisks } from "@/lib/filingDocData";
import { issueStatus } from "@/lib/types";

export const maxDuration = 60;

/** A 10-K's risk titles against the year before: ?doc=<accession number> (public SEC data). */
export async function GET(req: Request, { params }: { params: Promise<{ symbol: string }> }) {
  const symbol = normalizeSymbol((await params).symbol);
  const accn = readDocName(new URL(req.url).searchParams.get("doc"))?.accn;
  if (!symbol || !accn) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  const result = await getRisks(symbol, accn);
  const cache = result.ok ? "public, s-maxage=86400, stale-while-revalidate=604800" : "no-store";
  return NextResponse.json(result, { status: result.ok ? 200 : issueStatus(result.error), headers: { "Cache-Control": cache } });
}
