import { NextResponse } from "next/server";
import { dataSource, getDailyHistory, normalizeSymbol } from "@/lib/data";
import { issueStatus, type PriceHistory, type Result } from "@/lib/types";

/**
 * Daily bars (up to 5 years, oldest first, from the price store) for one stock, with their source.
 * Read by our price chart, the plan builder's suggested levels and the ATR stop. Licensed FMP
 * prices: behind the beta gate and never in shared caches.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ symbol: string }> }) {
  const symbol = normalizeSymbol((await params).symbol);
  if (!symbol) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  const history = await getDailyHistory(symbol);
  const result: Result<PriceHistory> = history.ok ? { ok: true, data: { source: dataSource(), days: history.data }, fetchedAt: history.fetchedAt } : history;
  const status = result.ok ? 200 : issueStatus(result.error);
  return NextResponse.json(result, { status, headers: { "Cache-Control": "private, max-age=300" } });
}
