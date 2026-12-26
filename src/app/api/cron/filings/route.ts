import { NextResponse } from "next/server";
import { getDb } from "@/db/client";
import { isAuthorizedCron } from "@/lib/cron";
import { symbolsInUse } from "@/lib/dailyPricesData";
import { prepareDocs } from "@/lib/filingDocData";
import { runWatch } from "@/lib/filingWatchData";

export const maxDuration = 60;

/**
 * Filing watch (vercel.json, three times on weekdays): checks the companies people follow, least
 * recently checked first, reads new reports' text, and pushes new cards and red flags to their
 * followers' phones; what is left of its time reads their newest reports, so they open at once in
 * the reader. Vercel runs it only at those times, so an alert arrives within hours of the filing.
 */
export async function GET(request: Request) {
  if (!isAuthorizedCron(request.headers.get("authorization"))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const db = getDb();
  if (!db) return NextResponse.json({ error: "database_not_configured" }, { status: 503 });
  const deadline = Date.now() + 45_000;
  const watch = await runWatch(db, { budgetMs: 45_000 });
  const docs = await prepareDocs(db, await symbolsInUse(db), { deadline });
  const summary = { ...watch, docs };
  console.log(JSON.stringify({ event: "watch_run", ...summary }));
  return NextResponse.json(summary);
}
