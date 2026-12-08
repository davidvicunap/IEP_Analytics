// Server-side: a hub row's summary of one stock, from public SEC data only (no FMP quota): its
// industry, condition score, latest report, this week's filings and when results are next expected. One database read and
// the filings list (cached), so a row answers in milliseconds and the CDN can keep it.
import { mapLimit } from "./data";
import { conditionForCik } from "./conditionData";
import { getFilings } from "./filings";
import { ensureSic } from "./peers";
import { secDb, secFetchedAt, secMissing } from "./secSample";
import { getSecurity } from "./securities";
import { pickFilings, type SnapshotBatch, type SnapshotPayload } from "./snapshotShared";
import type { Result } from "./types";

export async function getSnapshot(symbol: string): Promise<Result<SnapshotPayload>> {
  const db = await secDb().catch(() => undefined);
  if (db === undefined) return { ok: false, error: "upstream" };
  if (!db) return { ok: false, error: "not_configured" };
  let security;
  try {
    security = await getSecurity(db, symbol);
  } catch {
    return { ok: false, error: "upstream" };
  }
  if (!security) return { ok: false, error: secMissing() };
  // The industry is read once from the SEC and kept (the backfill has most companies already).
  const [r, sic, condition] = await Promise.all([getFilings(security.symbol), ensureSic(db, security.cik).catch(() => null), conditionForCik(db, security.cik).catch(() => null)]);
  const filings: SnapshotPayload["filings"] = r.ok ? { ok: true, data: pickFilings(r.data.filings) } : { ok: false, error: r.error };
  return { ok: true, data: { symbol: security.symbol, cik: security.cik, industry: sic?.sicDescription ?? null, condition, filings }, fetchedAt: secFetchedAt() };
}

/** Several rows at once, a few at a time (the filings list may have to come from the SEC). */
const BATCH_CONCURRENCY = 4;

export async function getSnapshots(symbols: string[]): Promise<SnapshotBatch> {
  const results = await mapLimit(symbols, BATCH_CONCURRENCY, getSnapshot);
  return { items: Object.fromEntries(symbols.map((s, i) => [s, results[i]])) };
}
