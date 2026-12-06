import { NextResponse } from "next/server";
import { getTreasuryCurve } from "@/lib/data";
import { issueStatus } from "@/lib/types";

/**
 * US Treasury yields at every maturity (FMP), for the options lab's risk-free rate. One call,
 * cached 12 hours and shared with valuation's 10-year rate. Licensed: behind the beta gate.
 */
export async function GET() {
  const result = await getTreasuryCurve();
  return NextResponse.json(result, { status: result.ok ? 200 : issueStatus(result.error), headers: { "Cache-Control": result.ok ? "private, max-age=3600" : "no-store" } });
}
