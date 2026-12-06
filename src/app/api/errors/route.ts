import { NextResponse } from "next/server";
import { cleanReport } from "@/lib/errorReports";
import { recordError } from "@/lib/errorStore";
import { sameOrigin } from "@/lib/researchServer";

const MAX_BYTES = 4000;

/**
 * One error from this app's pages: `{ kind, route, name, message, frame }`, checked and scrubbed
 * again here (cleanReport), then logged and counted for /stats. Nothing about who sent it is kept.
 */
export async function POST(request: Request) {
  const headers = { "Cache-Control": "private, no-store" };
  if (!sameOrigin(request)) return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403, headers });
  const text = await request.text().catch(() => "");
  if (text.length > MAX_BYTES) return NextResponse.json({ ok: false, error: "invalid" }, { status: 413, headers });
  let body: unknown = null;
  try {
    body = JSON.parse(text);
  } catch {
    // stays null
  }
  const report = cleanReport(body);
  if (!report) return NextResponse.json({ ok: false, error: "invalid" }, { status: 400, headers });
  await recordError(report);
  return NextResponse.json({ ok: true, data: { recorded: true }, fetchedAt: new Date().toISOString() }, { headers });
}
