// Server-side: value and momentum for your companies (yourCompanies.ts has the rules). The SEC
// figures come from the screener's universe and each company's stored inputs; the closes from
// the price store as they are (storedAsIs: no FMP call once stored, at most `fills` first fills);
// share counts from the SEC cover page (cached a day, as in comps).
import { coverOf } from "./compsData";
import { storedAsIs, type HistoryDeps } from "./dailyPricesData";
import { companyNewestYear, fiscalYear } from "./peers";
import { getUniverse } from "./screenerData";
import { secDb } from "./secSample";
import type { Result } from "./types";
import { MAX_YOURS, yourRow, type YoursPayload } from "./yourCompanies";

export async function getYourCompanies(symbols: readonly string[], deps: HistoryDeps, fills: number, priceSource: string, now = new Date()): Promise<Result<YoursPayload>> {
  const u = await getUniverse();
  if (!u.ok) return u;
  const db = await secDb();
  if (!db) return { ok: false, error: "not_configured" };
  const wanted = [...new Set(symbols)].slice(0, MAX_YOURS);
  const bySymbol = new Map(u.data.rows.map((r) => [r.symbol, r]));
  const read = wanted.length ? await storedAsIs(wanted, deps, fills) : new Map();
  let pricesAt: string | null = null;
  const rows = [];
  for (const symbol of wanted) {
    const row = bySymbol.get(symbol) ?? null;
    const [y, cover] = row ? await Promise.all([companyNewestYear(db, row.cik, u.data.year), coverOf(row.cik)]) : [null, null];
    const r = read.get(symbol);
    const closes = r?.ok ? r.data.map((c: { time: string; close: number }) => ({ time: c.time, close: c.close })) : null;
    if (r?.ok && (pricesAt === null || r.fetchedAt < pricesAt)) pricesAt = r.fetchedAt;
    rows.push(yourRow({ symbol, sec: row && { name: row.name, sic: row.sic, factors: row.factors, inputs: y?.inputs ?? null }, closes, cover }, y ? fiscalYear(y) : u.data.year, now));
  }
  return { ok: true, data: { year: u.data.year, secUpdatedAt: u.data.updatedAt, priceSource, pricesAt, rows }, fetchedAt: pricesAt ?? u.data.updatedAt };
}
