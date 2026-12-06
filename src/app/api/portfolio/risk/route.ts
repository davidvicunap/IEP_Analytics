import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { dataSource, isDemo, normalizeSymbol, priceStoreDeps } from "@/lib/data";
import { isLookback, type Lookback } from "@/lib/portfolioRisk";
import { getPortfolioRisk, MAX_RISK_LIST } from "@/lib/portfolioRiskData";
import { notebookOwner } from "@/lib/researchServer";
import { batchSymbols } from "@/lib/snapshotShared";
import { tradeStore } from "@/lib/tradeStore";

export const maxDuration = 30;

/** A request's first fills of a never-stored series (one FMP call each); demo prices cost nothing. */
const FILLS_PER_REQUEST = 4;
const headers = { "Cache-Control": "private, max-age=60" };
const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status, headers: { "Cache-Control": "private, no-store" } });

/**
 * Portfolio risk from stored daily closes: `?years=1|3|5`, and either your holdings (`basis=holdings`,
 * read from your record) or a list at equal weights (`basis=followed&s=MSFT,KO,…`). Licensed FMP
 * prices: behind the beta gate and never in shared caches.
 */
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const years = Number(params.get("years") ?? 3);
  if (!isLookback(years)) return fail("invalid", 400);
  const basis = params.get("basis") === "followed" ? "followed" : "holdings";
  const deps = priceStoreDeps();
  if (!deps) return fail("not_configured", 503);
  const fills = isDemo() ? Number.POSITIVE_INFINITY : FILLS_PER_REQUEST;
  let input: Parameters<typeof getPortfolioRisk>[0];
  if (basis === "followed") {
    const list = batchSymbols(params.get("s"), normalizeSymbol, MAX_RISK_LIST);
    if (!list) return fail("invalid", 400);
    input = { basis, years: years as Lookback, list };
  } else {
    const owner = await notebookOwner(await cookies());
    if (!owner) return fail("beta_required", 401);
    const store = tradeStore();
    if (!store) return fail("not_configured", 503);
    try {
      input = { basis, years: years as Lookback, trades: await store.list(owner) };
    } catch (e) {
      console.error(JSON.stringify({ event: "portfolio_risk_error", op: "trades", message: e instanceof Error ? e.message : String(e) }));
      return fail("upstream", 502);
    }
  }
  try {
    const { answer, asOf } = await getPortfolioRisk(input, deps, fills);
    return NextResponse.json({ ok: true, data: { answer, source: dataSource() }, fetchedAt: asOf ?? new Date().toISOString() }, { headers });
  } catch (e) {
    console.error(JSON.stringify({ event: "portfolio_risk_error", op: "build", message: e instanceof Error ? e.message : String(e) }));
    return fail("upstream", 502);
  }
}
