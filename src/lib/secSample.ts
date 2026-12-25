// Demo mode's SEC sample (demo/sec-sample/, recorded by scripts/record-sec-sample.ts): real,
// public-domain SEC responses for a few companies and the yearly figures of their industry
// peers, served through the same loaders as live data. Used only in demo mode without a
// database. Nothing here touches the network, and sample figures never go into the data cache
// beside live ones.
import { getDb, type Db } from "@/db/client";
import { companyMetrics, companyQuarters, securities } from "@/db/schema";
import { isDemo } from "./data";
import { SAMPLE_DIR, type SampleManifest } from "./secSampleShared";
import type { DataIssue } from "./types";

/** A request for something the sample didn't record (an SEC URL or a company). */
export class SampleMiss extends Error {
  readonly kind = "not_in_sample" as const;
  constructor(what: string) {
    super(`sec sample: ${what} isn't recorded`);
  }
}

/** The sample's issue for an error, if it is a miss (checked by shape: bundles have their own class). */
export function sampleIssue(e: unknown): DataIssue | null {
  return (e as { kind?: unknown } | null)?.kind === "not_in_sample" ? "not_in_sample" : null;
}

// Read at runtime from the working directory through process.getBuiltinModule, as the database
// client loads PGlite: the bundler can't see these reads, so it neither ships the sample nor
// traces the whole project into every function.
function builtin<T>(id: string): T {
  return (process as unknown as { getBuiltinModule(id: string): T }).getBuiltinModule(id);
}
const file = (name: string) => `${process.cwd()}/${SAMPLE_DIR}/${name}`;
const exists = (name: string) => builtin<typeof import("node:fs")>("node:fs").existsSync(file(name));
const readJson = (name: string): unknown => JSON.parse(builtin<typeof import("node:fs")>("node:fs").readFileSync(file(name), "utf8"));

/** A recorded file's bytes, or null when the sample doesn't have it. */
export function sampleBytes(name: string): Uint8Array | null {
  return exists(name) ? new Uint8Array(builtin<typeof import("node:fs")>("node:fs").readFileSync(file(name))) : null;
}

/** One copy per process (pages and API routes are separate bundles). */
function shared<T>(name: string): { get: () => T | undefined; set: (v: T | undefined) => void } {
  const g = globalThis as unknown as Record<symbol, T | undefined>;
  const key = Symbol.for(`iep.secSample.${name}`);
  return { get: () => g[key], set: (v) => void (g[key] = v) };
}

const manifestSlot = shared<SampleManifest | null>("manifest");

export function sampleManifest(): SampleManifest | null {
  let m = manifestSlot.get();
  if (m === undefined) {
    m = exists("manifest.json") ? (readJson("manifest.json") as SampleManifest) : null;
    manifestSlot.set(m);
  }
  return m;
}

/** Demo mode without a database: SEC data comes from the recorded sample. */
export function usingSample(): boolean {
  return isDemo() && !getDb() && sampleManifest() !== null;
}

/** "Updated" time of SEC data: when the sample was recorded, or now for a live answer. */
export function secFetchedAt(): string {
  return usingSample() ? sampleManifest()!.recordedAt : new Date().toISOString();
}

/** The issue for a company with no SEC record: outside the sample, or unknown to the SEC. */
export function secMissing(): DataIssue {
  return usingSample() ? "not_in_sample" : "not_found";
}

/** Live data goes through `cached`; the sample is read directly, so it is never cached as live. */
export function liveCached<A extends unknown[], R>(load: (...a: A) => Promise<R>, cached: (...a: A) => Promise<R>): (...a: A) => Promise<R> {
  return (...a) => (usingSample() ? load(...a) : cached(...a));
}

const RECORDED = [
  { dir: "facts", url: /^https:\/\/data\.sec\.gov\/api\/xbrl\/companyfacts\/(CIK\d{10})\.json$/ },
  { dir: "submissions", url: /^https:\/\/data\.sec\.gov\/submissions\/(CIK\d{10})\.json$/ },
];
const responses = shared<Map<string, unknown>>("responses");

/** The recorded answer to an SEC URL; anything else is a miss. */
export function sampleJson(url: string): unknown {
  for (const r of RECORDED) {
    const id = url.match(r.url)?.[1];
    if (!id) continue;
    const name = `${r.dir}/${id}.json`;
    const memo = responses.get() ?? new Map<string, unknown>();
    responses.set(memo);
    if (!memo.has(name)) {
      if (!exists(name)) throw new SampleMiss(url);
      memo.set(name, readJson(name));
    }
    return memo.get(name);
  }
  throw new SampleMiss(url);
}

type SecurityRow = { symbol: string; cik: number; name: string; exchange: string | null; rank: number | null; sic: number | null; sicDescription: string | null };
type Sources = Record<string, { c: string; a: string; e: string; s?: string }>;
type MetricsRow = { cik: number; year: number; periodEnd?: string | null; inputs: Record<string, number>; sources?: Sources | null };
type QuarterRow = { cik: number; quarter: string; inputs: Record<string, number>; sources?: Sources | null };

/** An in-memory Postgres (PGlite) holding the sample's companies and yearly figures. */
async function openSampleDb(m: SampleManifest): Promise<Db> {
  const load = builtin<typeof import("node:module")>("node:module").createRequire(`${process.cwd()}/`);
  const { PGlite } = load("@electric-sql/pglite") as typeof import("@electric-sql/pglite");
  const { drizzle } = load("drizzle-orm/pglite") as typeof import("drizzle-orm/pglite");
  const { migrate } = load("drizzle-orm/pglite/migrator") as typeof import("drizzle-orm/pglite/migrator");
  const pg = new PGlite();
  await migrate(drizzle(pg), { migrationsFolder: `${process.cwd()}/drizzle` });
  const db = drizzle(pg, { schema: { securities, companyMetrics, companyQuarters } }) as unknown as Db;
  const at = new Date(m.recordedAt);
  const rows = readJson("securities.json") as SecurityRow[];
  // SIC codes were checked when recording: nothing asks the SEC for them again.
  await db.insert(securities).values(rows.map((r) => ({ ...r, active: true, source: "SEC", sicCheckedAt: at, updatedAt: at })));
  const metrics = readJson("metrics.json") as MetricsRow[];
  for (let i = 0; i < metrics.length; i += 500) await db.insert(companyMetrics).values(metrics.slice(i, i + 500).map((r) => ({ ...r, sources: r.sources ?? null, updatedAt: at })));
  // The condition score's quarters (recorded since the score was added).
  const quarters = exists("quarters.json") ? (readJson("quarters.json") as QuarterRow[]) : [];
  for (let i = 0; i < quarters.length; i += 500) await db.insert(companyQuarters).values(quarters.slice(i, i + 500).map((r) => ({ ...r, sources: r.sources ?? null, updatedAt: at })));
  return db;
}

const dbSlot = shared<Promise<Db>>("db");

export function sampleDb(): Promise<Db> {
  let p = dbSlot.get();
  if (!p) {
    const m = sampleManifest();
    if (!m) return Promise.reject(new SampleMiss("the sample"));
    p = openSampleDb(m);
    dbSlot.set(p);
    p.catch(() => dbSlot.get() === p && dbSlot.set(undefined)); // a failed start is tried again
  }
  return p;
}

/** The database SEC loaders read: the real one, the sample's in demo mode, or none. */
export async function secDb(): Promise<Db | null> {
  const db = getDb();
  if (db) return db;
  return usingSample() ? sampleDb() : null;
}
