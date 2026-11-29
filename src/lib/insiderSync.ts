// Server: reads insider filings ahead of time for every company someone follows, holds or keeps a
// notebook on, so their Insiders view never waits on the SEC. Run daily by /api/cron/insiders,
// most overdue first, under a time budget (what doesn't fit is first in line the next day).
import { eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { insiderChecks, researchNotes, securities, trades, userPrefs } from "@/db/schema";
import { refreshInsiders } from "./insiders";
import { sanitizeList } from "./watchlistShared";

/** A company read less than this long ago is left for the next run. */
export const SYNC_STALE_MS = 12 * 60 * 60 * 1000;
const CHUNK = 500;
const PER_COMPANY_MS = 20_000;

export interface Due {
  cik: number;
  checkedAt: Date | null;
  pending: number;
}

/** Which companies to read, most overdue first: never read, then with filings left to read, then the oldest. Fresh ones are skipped. */
export function dueForSync(list: Due[], now: number, staleMs = SYNC_STALE_MS): number[] {
  const rank = (d: Due) => (d.checkedAt === null ? 0 : d.pending > 0 ? 1 : 2);
  const at = (d: Due) => d.checkedAt?.getTime() ?? 0;
  return list
    .filter((d) => d.checkedAt === null || d.pending > 0 || now - d.checkedAt.getTime() > staleMs)
    .sort((a, b) => rank(a) - rank(b) || at(a) - at(b))
    .map((d) => d.cik);
}

/** Every symbol on someone's followed list, in a notebook or in the trade record. */
export async function trackedSymbols(db: Db): Promise<string[]> {
  const [lists, notes, held] = await Promise.all([
    db.select({ value: userPrefs.value }).from(userPrefs).where(eq(userPrefs.key, "watchlist")),
    db.selectDistinct({ symbol: researchNotes.symbol }).from(researchNotes),
    db.selectDistinct({ symbol: trades.symbol }).from(trades),
  ]);
  return [...new Set([...lists.flatMap((r) => sanitizeList(r.value)), ...notes.map((r) => r.symbol), ...held.map((r) => r.symbol)])];
}

async function inChunks<T, R>(items: T[], run: (chunk: T[]) => Promise<R[]>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += CHUNK) out.push(...(await run(items.slice(i, i + CHUNK))));
  return out;
}

export interface SyncResult {
  tracked: number;
  due: number;
  synced: number;
  failed: number;
  left: number;
}

export async function syncTrackedInsiders(db: Db, opts: { budgetMs?: number; now?: number; read?: typeof refreshInsiders } = {}): Promise<SyncResult> {
  const { budgetMs = 45_000, read = refreshInsiders } = opts;
  const now = opts.now ?? Date.now();
  const deadline = Date.now() + budgetMs;
  const symbols = await trackedSymbols(db);
  const ciks = [...new Set((await inChunks(symbols, (s) => db.select({ cik: securities.cik }).from(securities).where(inArray(securities.symbol, s)))).map((r) => r.cik))];
  const checks = new Map((await inChunks(ciks, (c) => db.select().from(insiderChecks).where(inArray(insiderChecks.issuerCik, c)))).map((r) => [r.issuerCik, r]));
  const due = dueForSync(
    ciks.map((cik) => ({ cik, checkedAt: checks.get(cik)?.checkedAt ?? null, pending: checks.get(cik)?.pending ?? 0 })),
    now,
  );
  let synced = 0;
  let failed = 0;
  for (const cik of due) {
    const left = deadline - Date.now();
    if (left < 3_000) break;
    try {
      await read(db, cik, { budgetMs: Math.min(left - 1_000, PER_COMPANY_MS) });
      synced++;
    } catch (e) {
      failed++;
      console.error(JSON.stringify({ event: "insider_sync_error", cik, status: (e as { status?: number }).status ?? null }));
      if ((e as { status?: number }).status === 429) break; // the SEC asked us to slow down: the rest waits for tomorrow
    }
  }
  return { tracked: ciks.length, due: due.length, synced, failed, left: due.length - synced - failed };
}
