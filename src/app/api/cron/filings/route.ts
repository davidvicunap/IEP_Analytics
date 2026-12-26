import { NextResponse } from "next/server";
import { getDb } from "@/db/client";
import { isAuthorizedCron } from "@/lib/cron";
import { symbolsInUse } from "@/lib/dailyPricesData";
import { prepareKpis } from "@/lib/companyKpisData";
import { prepareDocs } from "@/lib/filingDocData";
import { runWatch } from "@/lib/filingWatchData";
import { prepareSegments } from "@/lib/segmentsData";

export const maxDuration = 60;

/**
 * Filing watch (vercel.json, three times on weekdays): checks the companies people follow, least
 * recently checked first, reads new reports' text, and pushes new cards and red flags to their
 * followers' phones; what is left of its time reads their newest reports, so they open at once in
 * the reader, then the segments and the figures in words their past reports give, so their lines
 * reach back years. Vercel runs it only at those times, so an alert arrives within hours of the filing.
 */
export async function GET(request: Request) {
  if (!isAuthorizedCron(request.headers.get("authorization"))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const db = getDb();
  if (!db) return NextResponse.json({ error: "database_not_configured" }, { status: 503 });
  const deadline = Date.now() + 45_000;
  const watch = await runWatch(db, { budgetMs: 45_000 });
  const symbols = await symbolsInUse(db);
  const docs = await prepareDocs(db, symbols, { deadline });
  const segments = await prepareSegments(db, symbols, { deadline });
  const kpis = await prepareKpis(db, symbols, { deadline });
  const summary = { ...watch, docs, segments, kpis };
  console.log(JSON.stringify({ event: "watch_run", ...summary }));
  return NextResponse.json(summary);
}
