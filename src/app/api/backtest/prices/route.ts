import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { FUNDS, MAX_BACKTEST, UNIVERSES, type Universe } from "@/lib/backtestLab";
import { getBacktestPrices } from "@/lib/backtestData";
import { hubSymbols } from "@/lib/companies";
import { isCrypto } from "@/lib/crypto";
import { dataSource, isDemo, normalizeSymbol, priceStoreDeps } from "@/lib/data";
import { notebookOwner, researchStore } from "@/lib/researchServer";
import { parseScreen, runScreen } from "@/lib/screener";
import { getUniverse } from "@/lib/screenerData";
import { batchSymbols } from "@/lib/snapshotShared";
import { tradeStore } from "@/lib/tradeStore";
import { issueStatus } from "@/lib/types";

export const maxDuration = 30;

/** A request's first fills of a never-stored series (one FMP call each); demo prices cost nothing. */
const FILLS_PER_REQUEST = 4;
const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status, headers: { "Cache-Control": "private, no-store" } });
const logError = (op: string, e: unknown) => console.error(JSON.stringify({ event: "backtest_error", op, message: e instanceof Error ? e.message : String(e) }));

/**
 * Daily prices for a backtest, on one calendar, with SPY's: `u=yours` (your theses and holdings,
 * read from your account, and the followed list in `s`), `u=funds` (broad index and sector funds),
 * or `u=screen&q=<a saved screen's query>` (its first 50 companies, in its order). Licensed
 * prices: behind the beta gate, never in shared caches.
 */
export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const raw = params.get("u") ?? "yours";
  if (!(UNIVERSES as readonly string[]).includes(raw)) return fail("invalid", 400);
  const universe = raw as Universe;
  const deps = priceStoreDeps();
  if (!deps) return fail("not_configured", 503);
  const fills = isDemo() ? Number.POSITIVE_INFINITY : FILLS_PER_REQUEST;

  let symbols: string[];
  let matched: number | undefined;
  let coins: string[] = [];
  if (universe === "funds") symbols = [...FUNDS];
  else if (universe === "screen") {
    const q = params.get("q");
    if (q === null || q.length > 2_000) return fail("invalid", 400);
    const u = await getUniverse();
    if (!u.ok) return fail(u.error, issueStatus(u.error));
    const run = runScreen(u.data.rows, parseScreen(new URLSearchParams(q)), MAX_BACKTEST);
    symbols = run.rows.map((r) => r.symbol);
    matched = run.matched;
  } else {
    const s = params.get("s");
    const followed = s ? batchSymbols(s, normalizeSymbol, MAX_BACKTEST) : [];
    if (!followed) return fail("invalid", 400);
    const owner = await notebookOwner(await cookies());
    let notes: { symbol: string }[] = [];
    let trades: Awaited<ReturnType<NonNullable<ReturnType<typeof tradeStore>>["list"]>> = [];
    if (owner) {
      try {
        [notes, trades] = await Promise.all([researchStore()?.list(owner) ?? [], tradeStore()?.list(owner) ?? []]);
      } catch (e) {
        logError("account", e);
        return fail("upstream", 502);
      }
    }
    const all = hubSymbols({ notes, trades, followed });
    // Coins trade every day: the rules here run on the market's days, so they're named and left out.
    coins = all.filter(isCrypto);
    symbols = all.filter((x) => !isCrypto(x)).slice(0, MAX_BACKTEST);
  }

  try {
    const priced = await getBacktestPrices({ universe, symbols, matched }, deps, fills, dataSource());
    const data = { ...priced, leftOut: [...priced.leftOut, ...coins.map((symbol) => ({ symbol, reason: "crypto" }))] };
    return NextResponse.json({ ok: true, data, fetchedAt: data.pricesAt ?? new Date().toISOString() }, { headers: { "Cache-Control": "private, max-age=60" } });
  } catch (e) {
    logError("build", e);
    return fail("upstream", 502);
  }
}
