// Net income from the annual report itself. The SEC's yearly frames keep the last figure filed, and a
// proxy statement repeats net income after the 10-K, often rounded: the yearly refresh marks those
// companies (secFrames.ts TO_READ), and this reads the figure from the company's own list, one
// small request that covers every year stored.
import { and, asc, eq, gte, inArray, sql } from "drizzle-orm";
import type { Db } from "@/db/client";
import { companyMetrics, securities } from "@/db/schema";
import { secJson } from "./sec";
import { conceptYear, LINES } from "./secFinancials";
import { cleanSources, TO_READ, type FetchJson, type FrameSource, type InputSources } from "./secFrames";

const CONCEPTS = LINES.find((l) => l.key === "netIncome")!.concepts;
/** Requests in flight at once; the SEC client spaces them out under its rate limit. */
const PARALLEL = 4;
/** Companies picked per run: more than a run has time for. */
const BATCH = 600;

export const conceptUrl = (cik: number, concept: string) => `https://data.sec.gov/api/xbrl/companyconcept/CIK${String(cik).padStart(10, "0")}/us-gaap/${concept}.json`;

const marked = sql`${companyMetrics.sources} ->> ${sql.raw(`'${TO_READ}'`)} is not null`;

/** A company's net income for each fiscal year end asked for, from its annual reports: the first concept that has it, as in the statements. */
export async function reportedNetIncome(cik: number, ends: string[], fetchJson: FetchJson): Promise<Map<string, { val: number; source: FrameSource }>> {
  const out = new Map<string, { val: number; source: FrameSource }>();
  for (const concept of CONCEPTS) {
    const left = ends.filter((e) => !out.has(e));
    if (!left.length) break;
    let json: unknown;
    try {
      json = await fetchJson(conceptUrl(cik, concept));
    } catch (e) {
      if ((e as { status?: number }).status === 404) continue; // never tagged
      throw e;
    }
    for (const end of left) {
      const f = conceptYear(json, end);
      if (f) out.set(end, { val: f.val, source: { c: concept, a: f.accn, e: f.end, ...(f.start ? { s: f.start } : {}) } });
    }
  }
  return out;
}

/**
 * Reads the marked companies' net income until the time is up, the best-known companies first. Each
 * is read once for all its marked years, from `since` on or for any year. A year no annual report
 * gives keeps what the refresh decided.
 */
export async function readNetIncomes(db: Db, budgetMs: number, since: number | null = null, fetchJson: FetchJson = secJson) {
  const until = Date.now() + budgetMs;
  const rank = sql`min(${securities.rank})`;
  const todo = await db
    .select({ cik: companyMetrics.cik })
    .from(companyMetrics)
    .innerJoin(securities, eq(securities.cik, companyMetrics.cik))
    .where(and(marked, eq(securities.active, true), since === null ? undefined : gte(companyMetrics.year, since)))
    .groupBy(companyMetrics.cik)
    .orderBy(sql`${rank} asc nulls last`, asc(companyMetrics.cik))
    .limit(BATCH);
  if (!todo.length) return { fresh: true as const };
  const rows = await db
    .select({ cik: companyMetrics.cik, year: companyMetrics.year, inputs: companyMetrics.inputs, sources: companyMetrics.sources })
    .from(companyMetrics)
    .where(and(inArray(companyMetrics.cik, todo.map((t) => t.cik)), marked));
  const byCik = new Map<number, typeof rows>();
  for (const r of rows) byCik.set(r.cik, [...(byCik.get(r.cik) ?? []), r]);

  let companies = 0;
  const queue = todo.map((t) => t.cik);
  const worker = async () => {
    for (let cik = queue.shift(); cik !== undefined && Date.now() < until; cik = queue.shift()) {
      const years = (byCik.get(cik) ?? []).map((r) => ({ ...r, sources: cleanSources(r.sources) }));
      let read;
      try {
        read = await reportedNetIncome(cik, years.map((r) => r.sources[TO_READ]!.e), fetchJson);
      } catch (e) {
        queue.length = 0; // the others stop too
        throw e;
      }
      for (const r of years) {
        const { [TO_READ]: mark, ...rest } = r.sources;
        const got = read.get(mark!.e);
        const sources: InputSources = got ? { ...rest, netIncome: got.source } : rest;
        await db
          .update(companyMetrics)
          .set({ inputs: got ? { ...r.inputs, netIncome: got.val } : r.inputs, sources: sources as Record<string, FrameSource> })
          .where(and(eq(companyMetrics.cik, r.cik), eq(companyMetrics.year, r.year)));
      }
      companies++;
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  return { companies, left: todo.length === BATCH ? `${BATCH}+` : todo.length - companies };
}
