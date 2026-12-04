import { NextResponse } from "next/server";
import { getDb } from "@/db/client";
import { isAuthorizedCron } from "@/lib/cron";
import { priceStoreDeps } from "@/lib/data";
import { refreshBudget } from "@/lib/dailyPrices";
import { refreshInUse, symbolsInUse } from "@/lib/dailyPricesData";
import { providerCallsToday, providerDailyLimit } from "@/lib/quota";

export const maxDuration = 60;

/** Most series one run renews (PRICE_REFRESH_MAX overrides). */
const DEFAULT_CAP = 60;
/** Stop starting new symbols after this long, to finish within maxDuration. */
const TIME_BOX_MS = 45_000;

/**
 * Weekdays after the close (vercel.json "37 23 * * 1-5", 18:37 or 19:37 New York): stores the
 * day's settled bar for every symbol in use (notebooks, trades, followed lists) and the SPY/QQQ
 * benchmarks, with what is left of the day's FMP quota (it resets at midnight UTC), so the next
 * day's first views cost no history call. Removes series nobody uses or reads.
 */
export async function GET(request: Request) {
  if (!isAuthorizedCron(request.headers.get("authorization"))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const db = getDb();
  const deps = priceStoreDeps();
  if (!db || !deps || deps.source.name !== "fmp") return NextResponse.json({ error: "not_configured" }, { status: 503 });
  try {
    const started = Date.now();
    const [calls, symbols] = await Promise.all([providerCallsToday("fmp"), symbolsInUse(db)]);
    const cap = Number(process.env.PRICE_REFRESH_MAX || DEFAULT_CAP);
    const budget = refreshBudget(calls, providerDailyLimit(), Number.isFinite(cap) && cap >= 0 ? cap : DEFAULT_CAP);
    const summary = await refreshInUse(symbols, deps, budget, started + TIME_BOX_MS);
    console.info(JSON.stringify({ event: "cron_prices", budget, callsBefore: calls, ...summary, ms: Date.now() - started }));
    return NextResponse.json({ ok: true, budget, ...summary });
  } catch (e) {
    console.error(JSON.stringify({ event: "cron_prices_failed", message: e instanceof Error ? e.message : String(e) }));
    return NextResponse.json({ error: "failed" }, { status: 502 });
  }
}
