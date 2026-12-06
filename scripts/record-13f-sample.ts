// Records the demo's 13F holders into demo/sec-sample/13f.json.gz: the daily job's own run over
// the SEC's two latest Form 13F data sets (public domain), kept for the sample's companies.
//   npx tsx scripts/record-13f-sample.ts
// Talks to sec.gov only (no FMP): two ~100 MB data sets read in byte ranges, and one
// fails-to-deliver file for the CUSIPs. The recording is checked: loaded into an empty database,
// every company must read exactly as it does in the database the job filled.
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { gzipSync } from "node:zlib";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "../src/db/schema";
import type { Db } from "../src/db/client";
import { readInstitutions, refreshInstitutions, type ThirteenFSource } from "../src/lib/institutionsData";
import { secUserAgent } from "../src/lib/sec";
import { exportInstitutions, INSTITUTIONS_SAMPLE, loadInstitutions } from "../src/lib/institutionsSample";
import { SAMPLE_DIR } from "../src/lib/secSampleShared";

const SAMPLE = ["MSFT", "NVDA", "KO", "JPM", "ORCL"];
const log = (event: string, extra: Record<string, unknown> = {}) => console.log(JSON.stringify({ event: `record13f_${event}`, ...extra }));

// Straight to sec.gov (the app's client answers from the sample in demo mode), at most 5 requests a second.
let next = 0;
async function get(url: string, range?: string): Promise<Response> {
  const wait = next - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  next = Date.now() + 200;
  const res = await fetch(url, { headers: { "User-Agent": secUserAgent(), ...(range ? { Range: range } : {}) }, signal: AbortSignal.timeout(300_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  if (range && res.status !== 206) throw new Error(`no byte ranges for ${url}`);
  return res;
}
const live: ThirteenFSource = {
  page: async (url) => (await get(url)).text(),
  async range(url, start, end) {
    const res = await get(url, start < 0 ? `bytes=${start}` : `bytes=${start}-${end ?? ""}`);
    const modified = res.headers.get("last-modified");
    return { bytes: new Uint8Array(await res.arrayBuffer()), size: Number(res.headers.get("content-range")!.split("/")[1]), modified: modified ? new Date(modified).toISOString() : null };
  },
  stream: async (url, start, end) => (await get(url, `bytes=${start}-${end}`)).body as unknown as AsyncIterable<Uint8Array>,
};

async function emptyDb(): Promise<Db> {
  const client = new PGlite();
  await migrate(drizzle(client), { migrationsFolder: "./drizzle" });
  return drizzle(client, { schema }) as unknown as Db;
}

async function main() {
  const db = await emptyDb();
  await db.insert(schema.userPrefs).values({ owner: "sample", key: "watchlist", value: SAMPLE, updatedAt: new Date() });
  // The latest quarter, then the one before (one data set a run, as in production).
  for (let run = 0; run < 2; run++) {
    const s = await refreshInstitutions(db, live);
    log("run", { ...s });
    if (s.failed || !s.read) throw new Error(`run ${run + 1} read nothing: ${JSON.stringify(s)}`);
  }
  const sample = await exportInstitutions(db, SAMPLE, new Date().toISOString());
  const check = await emptyDb();
  await loadInstitutions(check, sample);
  for (const symbol of SAMPLE) {
    const [a, b] = [await readInstitutions(db, symbol), await readInstitutions(check, symbol)];
    if (a.kind !== "report") throw new Error(`${symbol}: ${JSON.stringify(a)}`);
    if (!isDeepStrictEqual(a, b)) throw new Error(`${symbol} reads differently from the recording`);
    log("company", { symbol, quarter: a.quarter.period, holders: a.ownership.holders, previous: a.ownership.previous?.holders ?? null });
  }
  const out = path.resolve(SAMPLE_DIR, INSTITUTIONS_SAMPLE);
  const bytes = gzipSync(JSON.stringify(sample), { level: 9 });
  await writeFile(out, bytes);
  log("written", { file: out, kb: Math.round(bytes.length / 1024), positions: Object.values(sample.positions).reduce((n, xs) => n + xs.length, 0) });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
