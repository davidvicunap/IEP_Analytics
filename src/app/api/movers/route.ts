import { NextResponse } from "next/server";
import { dataSource, getMarketMovers } from "@/lib/data";
import { issueStatus } from "@/lib/types";

/**
 * The whole market's biggest movers today, when the data plan includes them (asked for only when
 * the hub's list is opened). Licensed FMP prices: behind the beta gate and never in shared caches.
 */
export async function GET() {
  const r = await getMarketMovers();
  const body = r.ok ? { ok: true, data: { ...r.data, source: dataSource() }, fetchedAt: r.fetchedAt } : r;
  return NextResponse.json(body, { status: r.ok ? 200 : issueStatus(r.error), headers: { "Cache-Control": "private, max-age=300" } });
}
