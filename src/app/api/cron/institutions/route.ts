import { NextResponse } from "next/server";
import { getDb } from "@/db/client";
import { isAuthorizedCron } from "@/lib/cron";
import { refreshInstitutions } from "@/lib/institutionsData";

export const maxDuration = 60;

/**
 * Daily (vercel.json "19 10 * * *"): institutional holders from the SEC's Form 13F data sets for
 * the companies in use, the latest quarter and the one before, one ~100 MB data set a run (read
 * in byte ranges and streamed, never held whole). Public data: no FMP calls.
 */
export async function GET(request: Request) {
  if (!isAuthorizedCron(request.headers.get("authorization"))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const db = getDb();
  if (!db) return NextResponse.json({ error: "database_not_configured" }, { status: 503 });
  const started = Date.now();
  try {
    const summary = await refreshInstitutions(db);
    console.info(JSON.stringify({ event: "cron_institutions", ...summary, ms: Date.now() - started }));
    return NextResponse.json({ ok: true, ...summary });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error(JSON.stringify({ event: "cron_institutions_failed", message }));
    return NextResponse.json({ error: "failed" }, { status: 502 });
  }
}
