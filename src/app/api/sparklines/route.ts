import { NextResponse } from "next/server";
import { dataSource, isDemo, normalizeSymbol, priceStoreDeps } from "@/lib/data";
import { batchSymbols } from "@/lib/snapshotShared";
import { MAX_SPARK_BATCH } from "@/lib/sparklines";
import { getSparklines } from "@/lib/sparklinesData";

export const maxDuration = 30;

/** A request's first fills of a never-stored series (one FMP call each); demo prices cost nothing. */
const FILLS_PER_REQUEST = 4;

/**
 * The hub's 3-month price lines: `?s=MSFT,KO,…`, each symbol's daily closes for the last three
 * months from the price store, with the time its series was last renewed. Licensed FMP prices:
 * behind the beta gate and never in shared caches.
 */
export async function GET(req: Request) {
  const symbols = batchSymbols(new URL(req.url).searchParams.get("s"), normalizeSymbol, MAX_SPARK_BATCH);
  if (!symbols) return NextResponse.json({ ok: false, error: "not_found" }, { status: 400 });
  const deps = priceStoreDeps();
  if (!deps) return NextResponse.json({ ok: false, error: "not_configured" }, { status: 503 });
  const batch = await getSparklines(symbols, deps, { fills: isDemo() ? MAX_SPARK_BATCH : FILLS_PER_REQUEST, source: dataSource() });
  return NextResponse.json({ ok: true, data: batch, fetchedAt: new Date().toISOString() }, { headers: { "Cache-Control": "private, max-age=300" } });
}
