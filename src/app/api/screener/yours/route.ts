import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { hubSymbols } from "@/lib/companies";
import { dataSource, isDemo, normalizeSymbol, priceStoreDeps } from "@/lib/data";
import { notebookOwner, researchStore } from "@/lib/researchServer";
import { batchSymbols } from "@/lib/snapshotShared";
import { tradeStore } from "@/lib/tradeStore";
import { issueStatus } from "@/lib/types";
import { MAX_YOURS } from "@/lib/yourCompanies";
import { getYourCompanies } from "@/lib/yourCompaniesData";

export const maxDuration = 30;

/** A request's first fills of a never-stored series (one FMP call each). */
const FILLS_PER_REQUEST = 4;
const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status, headers: { "Cache-Control": "private, no-store" } });

/**
 * Value and momentum for your companies: your theses and holdings (read from your account) and the
 * followed list in `s` (kept in the browser). Licensed prices: behind the beta gate, never in
 * shared caches. Demo prices are simulated, so demo mode answers `demo_prices` rather than set
 * them against real SEC figures.
 */
export async function GET(req: Request) {
  if (isDemo()) return fail("demo_prices", issueStatus("demo_prices"));
  const deps = priceStoreDeps();
  if (!deps) return fail("not_configured", 503);
  const raw = new URL(req.url).searchParams.get("s");
  const followed = raw ? batchSymbols(raw, normalizeSymbol, MAX_YOURS) : [];
  if (!followed) return fail("invalid", 400);
  const owner = await notebookOwner(await cookies());
  let notes: { symbol: string }[] = [];
  let trades: Awaited<ReturnType<NonNullable<ReturnType<typeof tradeStore>>["list"]>> = [];
  if (owner) {
    try {
      [notes, trades] = await Promise.all([researchStore()?.list(owner) ?? [], tradeStore()?.list(owner) ?? []]);
    } catch (e) {
      console.error(JSON.stringify({ event: "your_companies_error", op: "account", message: e instanceof Error ? e.message : String(e) }));
      return fail("upstream", 502);
    }
  }
  try {
    const r = await getYourCompanies(hubSymbols({ notes, trades, followed }), deps, FILLS_PER_REQUEST, dataSource());
    if (!r.ok) return fail(r.error, issueStatus(r.error));
    return NextResponse.json(r, { headers: { "Cache-Control": "private, max-age=300" } });
  } catch (e) {
    console.error(JSON.stringify({ event: "your_companies_error", op: "build", message: e instanceof Error ? e.message : String(e) }));
    return fail("upstream", 502);
  }
}
