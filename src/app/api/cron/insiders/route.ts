import { NextResponse } from "next/server";
import { getDb } from "@/db/client";
import { isAuthorizedCron } from "@/lib/cron";
import { syncTrackedInsiders } from "@/lib/insiderSync";

export const maxDuration = 60;

/** Daily (vercel.json): reads new insider filings for every company someone follows, holds or researches. */
export async function GET(request: Request) {
  if (!isAuthorizedCron(request.headers.get("authorization"))) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const db = getDb();
  if (!db) return NextResponse.json({ error: "database_not_configured" }, { status: 503 });
  try {
    const result = await syncTrackedInsiders(db, { budgetMs: 50_000 });
    console.info(JSON.stringify({ event: "cron_insiders", ...result }));
    return NextResponse.json({ ok: true, ...result });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error(JSON.stringify({ event: "cron_insiders_failed", message }));
    return NextResponse.json({ error: "failed" }, { status: 502 });
  }
}
