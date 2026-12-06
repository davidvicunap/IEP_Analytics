// The demo's 13F holders (demo/sec-sample/13f.json.gz, recorded by scripts/record-13f-sample.ts):
// what the daily job stored for the sample's companies from two real SEC data sets, loaded into
// the sample's in-memory Postgres the first time someone opens a company's institutions, and read
// by the same code as live data.
import { inArray } from "drizzle-orm";
import { getDb, type Db } from "@/db/client";
import { cusips, instCoverage, instPositions, instQuarters } from "@/db/schema";
import { sampleBytes, sampleDb, usingSample } from "./secSample";

export const INSTITUTIONS_SAMPLE = "13f.json.gz";

export interface InstitutionsSample {
  recordedAt: string;
  quarters: (Omit<typeof instQuarters.$inferSelect, "publishedAt" | "processedAt"> & { publishedAt: string | null; processedAt: string })[];
  cusips: { symbol: string; cusip: string | null; seenOn: string | null; source: string | null }[];
  coverage: { period: string; cusip: string }[];
  names: string[];
  /** By "period|cusip": [cik, shares, value, index in names]. */
  positions: Record<string, [number, number, number, number][]>;
}

/** What the database holds for some tickers' CUSIPs, compactly. */
export async function exportInstitutions(db: Db, symbols: string[], recordedAt: string): Promise<InstitutionsSample> {
  const cs = await db.select().from(cusips).where(inArray(cusips.symbol, symbols));
  const codes = cs.flatMap((c) => (c.cusip ? [c.cusip] : []));
  const quarters = await db.select().from(instQuarters);
  const coverage = await db.select().from(instCoverage).where(inArray(instCoverage.cusip, codes));
  const rows = await db.select().from(instPositions).where(inArray(instPositions.cusip, codes));
  const names: string[] = [];
  const index = new Map<string, number>();
  const positions: InstitutionsSample["positions"] = {};
  for (const r of rows.sort((a, b) => a.period.localeCompare(b.period) || a.cusip.localeCompare(b.cusip) || a.cik - b.cik)) {
    if (!index.has(r.name)) index.set(r.name, names.push(r.name) - 1);
    (positions[`${r.period}|${r.cusip}`] ??= []).push([r.cik, r.shares, r.value, index.get(r.name)!]);
  }
  return {
    recordedAt,
    quarters: quarters.map((q) => ({ ...q, publishedAt: q.publishedAt?.toISOString() ?? null, processedAt: q.processedAt.toISOString() })),
    cusips: cs.map(({ symbol, cusip, seenOn, source }) => ({ symbol, cusip, seenOn, source })),
    coverage,
    names,
    positions,
  };
}

/** Puts a recorded sample into a database (an empty one: the demo's). */
export async function loadInstitutions(db: Db, s: InstitutionsSample): Promise<void> {
  const at = new Date(s.recordedAt);
  if (s.quarters.length) await db.insert(instQuarters).values(s.quarters.map((q) => ({ ...q, publishedAt: q.publishedAt ? new Date(q.publishedAt) : null, processedAt: new Date(q.processedAt) })));
  if (s.cusips.length) await db.insert(cusips).values(s.cusips.map((c) => ({ ...c, checkedAt: at })));
  if (s.coverage.length) await db.insert(instCoverage).values(s.coverage);
  const rows = Object.entries(s.positions).flatMap(([key, xs]) => {
    const [period, cusip] = key.split("|");
    return xs.map(([cik, shares, value, name]) => ({ period, cusip, cik, shares, value, name: s.names[name] }));
  });
  for (let i = 0; i < rows.length; i += 5_000) await db.insert(instPositions).values(rows.slice(i, i + 5_000));
}

const slot = Symbol.for("iep.secSample.institutions");

/** The database institutions are read from: the real one, the demo sample's with its 13F holders, or none. */
export function institutionsDb(): Promise<Db | null> {
  const db = getDb();
  if (db) return Promise.resolve(db);
  if (!usingSample()) return Promise.resolve(null);
  const g = globalThis as unknown as Record<symbol, Promise<Db> | undefined>;
  let p = g[slot];
  if (!p) {
    p = sampleDb().then(async (sample) => {
      const bytes = sampleBytes(INSTITUTIONS_SAMPLE);
      if (bytes) {
        const zlib = (process as unknown as { getBuiltinModule(id: "node:zlib"): typeof import("node:zlib") }).getBuiltinModule("node:zlib");
        await loadInstitutions(sample, JSON.parse(zlib.gunzipSync(bytes).toString("utf8")) as InstitutionsSample);
      }
      return sample;
    });
    g[slot] = p;
    p.catch(() => g[slot] === p && (g[slot] = undefined));
  }
  return p;
}
