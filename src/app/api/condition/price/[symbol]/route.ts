import { NextResponse } from "next/server";
import { normalizeSymbol } from "@/lib/data";
import { getPricePosition } from "@/lib/pricePosition";
import { issueStatus } from "@/lib/types";

export const maxDuration = 30;

/** Price against the company's own history, 1–10, kept apart from the condition score (behind the beta gate: it reads quotes). */
export async function GET(_req: Request, { params }: { params: Promise<{ symbol: string }> }) {
  const symbol = normalizeSymbol((await params).symbol);
  if (!symbol) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  const result = await getPricePosition(symbol);
  const status = result.ok ? 200 : issueStatus(result.error);
  return NextResponse.json(result, { status, headers: { "Cache-Control": "private, no-store" } });
}
