import { NextResponse } from "next/server";
import { getProfile, normalizeSymbol } from "@/lib/data";
import { issueStatus } from "@/lib/types";

export const maxDuration = 30;

/** What a company does (licensed FMP data, kept a day): behind the beta gate, read only when Numbers › Highlights is open. */
export async function GET(_req: Request, { params }: { params: Promise<{ symbol: string }> }) {
  const symbol = normalizeSymbol((await params).symbol);
  if (!symbol) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  const result = await getProfile(symbol);
  return NextResponse.json(result, { status: result.ok ? 200 : issueStatus(result.error), headers: { "Cache-Control": "private, no-store" } });
}
