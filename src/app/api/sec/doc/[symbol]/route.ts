import { NextResponse } from "next/server";
import { normalizeSymbol } from "@/lib/data";
import { readDocName } from "@/lib/filingDoc";
import { getDoc } from "@/lib/filingDocData";
import { issueStatus } from "@/lib/types";

export const maxDuration = 60;

/**
 * A filing for the reader, whole: ?doc=10-K|10-Q|release|8-K|proxy (the newest), an accession
 * number, or both (public SEC data).
 */
export async function GET(req: Request, { params }: { params: Promise<{ symbol: string }> }) {
  const symbol = normalizeSymbol((await params).symbol);
  const wanted = readDocName(new URL(req.url).searchParams.get("doc"));
  if (!symbol || !wanted) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  const result = await getDoc(symbol, wanted);
  // A given filing never changes; "the newest" does when one arrives.
  const cache = !result.ok ? "no-store" : wanted.accn ? "public, s-maxage=86400, stale-while-revalidate=604800" : "public, s-maxage=900, stale-while-revalidate=3600";
  return NextResponse.json(result, { status: result.ok ? 200 : issueStatus(result.error), headers: { "Cache-Control": cache } });
}
