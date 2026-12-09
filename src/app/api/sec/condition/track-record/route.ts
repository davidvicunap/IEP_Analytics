import { NextResponse } from "next/server";
import { getTrackRecord } from "@/lib/conditionData";
import { issueStatus } from "@/lib/types";

export const maxDuration = 60;

/** How each condition score fared a year later on the fundamentals, over the stored past years (public SEC data). */
export async function GET() {
  const result = await getTrackRecord();
  const status = result.ok ? 200 : issueStatus(result.error);
  return NextResponse.json(result, {
    status,
    headers: result.ok ? { "Cache-Control": "public, s-maxage=21600, stale-while-revalidate=86400" } : { "Cache-Control": "no-store" },
  });
}
