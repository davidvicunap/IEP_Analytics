import { NextResponse } from "next/server";
import { normalizeSymbol } from "@/lib/data";
import { getFinancials } from "@/lib/financials";
import { kpiSnapshot, type KpiSnapshot } from "@/lib/kpis";
import { issueStatus } from "@/lib/types";

export const maxDuration = 30;

export interface KpisPayload {
  symbol: string;
  cik: number;
  /** Null: no annual or quarterly figures in the filings. */
  snapshot: KpiSnapshot | null;
}

/** The business figures a thesis can watch, from the latest 10-Q or 10-K (public SEC data). */
export async function GET(_req: Request, { params }: { params: Promise<{ symbol: string }> }) {
  const symbol = normalizeSymbol((await params).symbol);
  if (!symbol) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  const fin = await getFinancials(symbol);
  if (!fin.ok) return NextResponse.json(fin, { status: issueStatus(fin.error), headers: { "Cache-Control": "no-store" } });
  const data: KpisPayload = { symbol, cik: fin.data.cik, snapshot: kpiSnapshot(fin.data) };
  return NextResponse.json({ ok: true, data, fetchedAt: fin.fetchedAt }, { headers: { "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400" } });
}
