// Records the demo's SEC sample into demo/sec-sample/: public-domain SEC responses for a few
// companies (never AAPL) and their industry peers, trimmed to what our parsers read. Demo mode
// serves it through the same loaders as live data (src/lib/secSample.ts), offline.
//   npx tsx scripts/record-sec-sample.ts
// Talks to sec.gov only (no FMP), at most 5 requests a second (the SEC asks for under 10).
// Each trimmed response is checked: parsing it must give exactly what parsing the full one does.
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { PGlite } from "@electric-sql/pglite";
import { and, eq, inArray, isNotNull, notInArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "../src/db/schema";
import type { Db } from "../src/db/client";
import { parseFilings } from "../src/lib/filings";
import { readNetIncomes } from "../src/lib/netIncome";
import { backfillSic, missingPastYear, newerYearDue, QUARTERS_KEPT, refreshCompanyMetrics, refreshCompanyQuarters } from "../src/lib/peers";
import { fetchCompanyTickers, secUserAgent, submissionsUrl } from "../src/lib/sec";
import { LINES, companyFactsUrl, parseCompanyFacts } from "../src/lib/secFinancials";
import { refreshSecurities } from "../src/lib/securities";
import { SAMPLE_DIR, type SampleManifest } from "../src/lib/secSampleShared";

const SAMPLE = ["MSFT", "NVDA", "KO", "JPM", "ORCL"];
const PEERS_PER_GROUP = 15; // largest listed companies in each sample company's SIC major group
const SIC_BUDGET_MS = 150_000; // SIC codes for the largest companies, until this runs out
const MIN_INTERVAL_MS = 200;

const log = (event: string, extra: Record<string, unknown> = {}) => console.log(JSON.stringify({ event: `record_${event}`, ...extra }));

let next = 0;
let requests = 0;
async function live(url: string): Promise<unknown> {
  const at = Math.max(Date.now(), next);
  next = at + MIN_INTERVAL_MS; // reserved before waiting: frames are read several at a time
  await new Promise((r) => setTimeout(r, at - Date.now()));
  requests++;
  const res = await fetch(url, { headers: { "User-Agent": secUserAgent(), Accept: "application/json" }, signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status} for ${url}`), { status: res.status });
  return res.json();
}

type Json = Record<string, unknown>;
const pick = (o: Json | undefined, keys: Iterable<string>): Json => Object.fromEntries([...keys].filter((k) => o && k in o).map((k) => [k, o![k]]));

/** companyfacts with only the concepts the statements read (and no labels or descriptions). */
function trimFacts(full: Json): Json {
  const facts = full.facts as { "us-gaap"?: Json; dei?: Json };
  const concepts = new Set(LINES.flatMap((l) => [...l.concepts, ...(l.fallback ?? []), ...(l.sum ?? [])]));
  const units = (c: unknown) => ({ units: (c as { units: unknown }).units });
  const gaap = Object.fromEntries(Object.entries(pick(facts["us-gaap"], concepts)).map(([k, v]) => [k, units(v)]));
  const dei = Object.fromEntries(Object.entries(pick(facts.dei, ["EntityCommonStockSharesOutstanding"])).map(([k, v]) => [k, units(v)]));
  const trimmed = { cik: full.cik, entityName: full.entityName, facts: { "us-gaap": gaap, dei } };
  if (!isDeepStrictEqual(parseCompanyFacts(trimmed), parseCompanyFacts(full))) throw new Error(`trimmed companyfacts for ${full.entityName} parse differently`);
  return trimmed;
}

const RECENT_FIELDS = ["accessionNumber", "form", "filingDate", "reportDate", "primaryDocument", "primaryDocDescription", "items", "isInlineXBRL"];

/** submissions with the recent filings' fields we read, and no older pages (not recorded). */
function trimSubmissions(full: Json): Json {
  const recent = (full.filings as { recent: Json }).recent;
  const trimmed = { cik: full.cik, name: full.name, sic: full.sic, sicDescription: full.sicDescription, filings: { recent: pick(recent, RECENT_FIELDS), files: [] } };
  if (!isDeepStrictEqual(parseFilings(trimmed.filings.recent), parseFilings(recent))) throw new Error(`trimmed submissions for ${full.name} parse differently`);
  return trimmed;
}

async function main() {
  const out = path.resolve(SAMPLE_DIR);
  const client = new PGlite();
  const db = drizzle(client, { schema }) as unknown as Db;
  await migrate(drizzle(client), { migrationsFolder: "./drizzle" });

  const tickers = await fetchCompanyTickers();
  requests++;
  await refreshSecurities(db, tickers);
  const { securities } = schema;
  const sampleRows = await db.select().from(securities).where(inArray(securities.symbol, SAMPLE));
  if (sampleRows.length !== SAMPLE.length) throw new Error(`not in the SEC list: ${SAMPLE.filter((s) => !sampleRows.some((r) => r.symbol === s))}`);
  log("tickers", { listed: tickers.length });

  log("sic", await backfillSic(db, SIC_BUDGET_MS, live));
  const withSic = await db.select({ symbol: securities.symbol, cik: securities.cik, sic: securities.sic }).from(securities).where(inArray(securities.symbol, SAMPLE));
  const groups = [...new Set(withSic.map((r) => (r.sic ? Math.floor(r.sic / 100) : null)))];
  if (groups.includes(null)) throw new Error("a sample company has no SIC: raise SIC_BUDGET_MS");

  const universe = new Set(withSic.map((r) => r.cik));
  for (const g of groups as number[]) {
    const peers = await db
      .select({ cik: securities.cik, rank: sql<number>`min(${securities.rank})` })
      .from(securities)
      .where(and(eq(securities.active, true), isNotNull(securities.sic), sql`${securities.sic} / 100 = ${g}`))
      .groupBy(securities.cik)
      .orderBy(sql`min(${securities.rank}) asc nulls last`)
      .limit(PEERS_PER_GROUP + SAMPLE.length);
    let added = 0;
    for (const p of peers) {
      if (added >= PEERS_PER_GROUP) break;
      if (!universe.has(p.cik)) added++;
      universe.add(p.cik);
    }
    log("group", { group: g, peers: added });
  }
  await db.delete(securities).where(notInArray(securities.cik, [...universe]));
  const metrics = await refreshCompanyMetrics(db, new Date(), live);
  log("metrics", metrics);
  // The year before, for the screener's Piotroski F (the cron stores it the day after).
  log("metrics_prior", await refreshCompanyMetrics(db, new Date(), live, metrics.year - 1));
  // The year after, for the companies that have already reported it (a fiscal year ending from June).
  if (await newerYearDue(db, metrics.year, new Date())) log("metrics_newer", await refreshCompanyMetrics(db, new Date(), live, metrics.year + 1));
  // The condition score's past years (its history and track record) and the quarters its
  // direction reads: the cron fills these over its next runs.
  for (let y = await missingPastYear(db, metrics.year); y !== null; y = await missingPastYear(db, metrics.year)) {
    log("metrics_past", await refreshCompanyMetrics(db, new Date(), live, y));
  }
  // Net income from the annual reports where the frames gave a proxy statement's.
  log("net_income", await readNetIncomes(db, 5 * 60_000, null, live));
  log("quarters", await refreshCompanyQuarters(db, new Date(), live, QUARTERS_KEPT));

  // Only what this script writes: the 13F holders (record-13f-sample.ts) stay.
  for (const d of ["facts", "submissions"]) await rm(path.join(out, d), { recursive: true, force: true });
  await mkdir(path.join(out, "facts"), { recursive: true });
  await mkdir(path.join(out, "submissions"), { recursive: true });
  for (const r of withSic) {
    const id = String(r.cik).padStart(10, "0");
    await writeFile(path.join(out, "facts", `CIK${id}.json`), JSON.stringify(trimFacts((await live(companyFactsUrl(r.cik))) as Json)));
    await writeFile(path.join(out, "submissions", `CIK${id}.json`), JSON.stringify(trimSubmissions((await live(submissionsUrl(r.cik))) as Json)));
    log("company", { symbol: r.symbol });
  }

  const rows = await db.select().from(securities).orderBy(sql`${securities.rank} asc nulls last`, securities.symbol);
  const stored = await db
    .select({ cik: schema.companyMetrics.cik, year: schema.companyMetrics.year, periodEnd: schema.companyMetrics.periodEnd, inputs: schema.companyMetrics.inputs, sources: schema.companyMetrics.sources })
    .from(schema.companyMetrics);
  const quarters = await db
    .select({ cik: schema.companyQuarters.cik, quarter: schema.companyQuarters.quarter, inputs: schema.companyQuarters.inputs, sources: schema.companyQuarters.sources })
    .from(schema.companyQuarters);
  await writeFile(
    path.join(out, "securities.json"),
    JSON.stringify(rows.map((r) => ({ symbol: r.symbol, cik: r.cik, name: r.name, exchange: r.exchange, rank: r.rank, sic: r.sic, sicDescription: r.sicDescription }))),
  );
  // Filing sources only for the years the condition score's evidence reads (the reference year and the one before).
  const trimmed = stored.map((r) => (r.year >= metrics.year - 1 ? r : { ...r, sources: null }));
  await writeFile(path.join(out, "metrics.json"), JSON.stringify(trimmed.sort((a, b) => a.cik - b.cik || a.year - b.year)));
  await writeFile(path.join(out, "quarters.json"), JSON.stringify(quarters.sort((a, b) => a.cik - b.cik || a.quarter.localeCompare(b.quarter))));
  const manifest: SampleManifest = {
    recordedAt: new Date().toISOString(),
    symbols: SAMPLE,
    companies: universe.size,
    metricsYear: metrics.year,
    requests,
  };
  await writeFile(path.join(out, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  log("done", { ...manifest, securities: rows.length, metrics: stored.length, quarters: quarters.length });
  await client.close();
}

main().catch((e) => {
  log("failed", { message: e instanceof Error ? e.message : String(e) });
  process.exit(1);
});
