import { NextResponse } from "next/server";
import { normalizeSymbol } from "@/lib/data";
import { getScores } from "@/lib/scoresData";
import { issueStatus } from "@/lib/types";

export const maxDuration = 30;

/**
 * Piotroski F, Altman Z and Beneish M from SEC filings. The original Altman Z reads licensed FMP
 * prices, so unlike /api/sec/* this stays behind the beta gate and isn't kept by shared caches.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ symbol: string }> }) {
  const symbol = normalizeSymbol((await params).symbol);
  if (!symbol) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  const result = await getScores(symbol);
  const status = result.ok ? 200 : issueStatus(result.error);
  return NextResponse.json(result, { status, headers: { "Cache-Control": "private, no-store" } });
}
