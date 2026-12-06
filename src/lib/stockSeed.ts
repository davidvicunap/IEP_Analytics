// What the stock page's server render reads for the header besides the quote: the next earnings
// date, through the same cached loader as /api/earnings (no extra provider calls). Seeded into
// useResource (seed.tsx), the line is in the first paint instead of arriving after hydration
// and pushing the page down. Capped: if the date isn't ready in time, or no source answers,
// nothing is seeded and the browser asks as it always did.
import { isCrypto } from "./crypto";
import { earningsUrl } from "./apiUrls";
import { getNextEarnings, type EarningsPayload } from "./earningsData";
import type { ViewResult } from "./resource";
import type { Result } from "./types";

/** How long the page waits for the earnings date before leaving it to the browser. */
export const STOCK_SEED_CAP_MS = 600;

export async function stockSeeds(
  symbol: string,
  { capMs = STOCK_SEED_CAP_MS, load = getNextEarnings }: { capMs?: number; load?: (symbol: string) => Promise<Result<EarningsPayload>> } = {},
): Promise<Record<string, ViewResult<unknown>>> {
  // A coin has no results dates: no earnings call.
  if (isCrypto(symbol)) return {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), capMs);
  });
  const read = load(symbol).catch((e) => {
    console.error(JSON.stringify({ event: "stock_seed_earnings_error", message: e instanceof Error ? e.message : String(e) }));
    return null;
  });
  const r = await Promise.race([read, late]);
  clearTimeout(timer);
  return r?.ok ? { [earningsUrl(symbol)]: r } : {};
}
