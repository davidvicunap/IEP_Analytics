// What the home page's server render reads for the person asking, so the first paint already
// knows their companies and whether the alerts box is there (no skeleton that later changes
// size, and quotes can start as soon as the page is interactive). A failed read is left out:
// the browser then asks the API itself and shows the error as usual.
import type { ViewResult } from "./resource";
import { NOTES_URL, TRADES_URL } from "./apiUrls";
import { notebookOwner, researchStore } from "./researchServer";
import { tradeStore } from "./tradeStore";
import { QUOTES_PER_REQUEST, dataSource, getQuotes } from "./data";
import type { QuoteSeed } from "./seed";

async function read<T>(load: () => Promise<T>, event: string): Promise<ViewResult<T> | null> {
  try {
    return {
      ok: true,
      data: await load(),
      fetchedAt: new Date().toISOString(),
    };
  } catch (e) {
    console.error(
      JSON.stringify({
        event,
        message: e instanceof Error ? e.message : String(e),
      }),
    );
    return null;
  }
}

export async function hubSeeds(jar: { get(name: string): { value: string } | undefined }): Promise<Record<string, ViewResult<unknown>>> {
  const owner = await notebookOwner(jar);
  if (!owner) return {};
  const notes = researchStore();
  const trades = tradeStore();
  const [n, t] = await Promise.all([notes ? read(() => notes.list(owner), "hub_seed_notes_error") : null, trades ? read(() => trades.list(owner), "hub_seed_trades_error") : null]);
  const out: Record<string, ViewResult<unknown>> = {};
  if (n) out[NOTES_URL] = n;
  if (t) out[TRADES_URL] = t;
  return out;
}

/** How long the page's quotes may take before the browser is left to ask for them. */
export const HUB_QUOTES_CAP_MS = 2000;

/**
 * The hub's quotes, read with the page through the same cache as /api/quotes (no extra
 * provider calls). Streamed in a Suspense boundary, so they never hold up the first paint;
 * null after `capMs` or on a failure, and the browser asks as it always did.
 */
export async function hubQuotes(symbols: string[], capMs = HUB_QUOTES_CAP_MS): Promise<QuoteSeed | null> {
  if (symbols.length === 0) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), capMs);
  });
  const read = getQuotes(symbols.slice(0, QUOTES_PER_REQUEST)).catch((e) => {
    console.error(JSON.stringify({ event: "hub_seed_quotes_error", message: e instanceof Error ? e.message : String(e) }));
    return null;
  });
  const entries = await Promise.race([read, late]);
  clearTimeout(timer);
  return entries ? { source: dataSource(), entries: entries.map(({ symbol, quote, fetchedAt, error }) => ({ symbol, quote, fetchedAt, error })) } : null;
}
