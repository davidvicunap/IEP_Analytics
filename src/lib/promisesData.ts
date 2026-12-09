// Server-side: promises against results (lib/promises.ts). The earlier of a company's two latest
// 10-Ks gives the outlook (its MD&A's sentences about what it expects, read once per filing into
// outlook_texts: one SEC request); the latest gives the results (the SEC financials and the
// segments, already cached for the report card). No FMP calls. Claude matches them only when
// asked (POST), and the comparison is stored per stock, language and set of sentences and
// figures, so it is written again only when a new 10-K arrives. New ones share the AI
// explanation's daily cap and per-person limit. Demo mode reads the sample's recorded sentences
// (scripts/record-outlook-sample.ts) and writes nothing without ANTHROPIC_API_KEY.
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { and, eq } from "drizzle-orm";
import { getDb, type Db } from "@/db/client";
import { explanations, outlookTexts } from "@/db/schema";
import { isDemo } from "./data";
import type { Fact, Lang } from "./explain";
import { EXPLAIN_MODEL } from "./explainData";
import { htmlToBlocks } from "./filingReader";
import { filingDocUrl, filingIndexUrl, getFilings, type Filing } from "./filings";
import { outlookSentences } from "./filingWatch";
import { mdnaOf } from "./filingWatchData";
import { getFinancials } from "./financials";
import { PromisesSchema, acceptPromises, pickStatements, promisesHash, resultFacts, resultYears, systemPrompt, userPrompt, type FilingRef, type PromiseClaim, type Statement } from "./promises";
import { providerCallsToday, providerDailyLimit, recordProviderCall } from "./quota";
import { secText } from "./sec";
import { SampleMiss, sampleBytes, sampleIssue, secDb, secMissing, usingSample } from "./secSample";
import { getSecurity } from "./securities";
import { getSegments } from "./segmentsData";
import type { DataIssue, Result } from "./types";

/** A failed read of a 10-K's text is tried again after this long. */
export const RETRY_MS = 6 * 3_600_000;
const DOC_TIMEOUT_MS = 40_000;

/** Why there is nothing to compare: one 10-K so far, no MD&A found, no outlook in it, no figures for the year. */
export type Missing = "one_10k" | "no_mdna" | "no_outlook" | "no_results";

export interface PromisesPayload {
  symbol: string;
  lang: Lang;
  outlook: FilingRef | null;
  results: FilingRef | null;
  statements: Statement[];
  facts: Fact[];
  missing?: Missing;
  /** Null until Claude has compared them (the page offers to). */
  claims: PromiseClaim[] | null;
  generatedAt: string | null;
  model: string | null;
  /** False when a comparison can't be written now: no API key, or today's cap reached. */
  canGenerate: boolean;
  why?: "not_configured" | "daily_cap";
}

// ---- The outlook ------------------------------------------------------------------------------

export interface OutlookRead {
  sentences: string[];
  noMdna: boolean;
}

/** Where the sample keeps a 10-K's outlook sentences. */
export const sampleName = (accn: string) => `outlook/${accn}.json`;

export async function readOutlookDoc(cik: number, f: Filing): Promise<OutlookRead> {
  const blocks = htmlToBlocks(await secText(filingDocUrl(cik, f), DOC_TIMEOUT_MS));
  const mdna = mdnaOf(blocks, f.form);
  return { sentences: mdna ? outlookSentences(mdna) : [], noMdna: !mdna };
}

async function outlookOf(db: Db, cik: number, f: Filing, now: Date): Promise<OutlookRead> {
  if (usingSample()) {
    const bytes = sampleBytes(sampleName(f.accn));
    if (!bytes) throw new SampleMiss(`${f.accn} outlook`);
    return JSON.parse(new TextDecoder().decode(bytes)) as OutlookRead;
  }
  const [row] = await db
    .select()
    .from(outlookTexts)
    .where(and(eq(outlookTexts.cik, cik), eq(outlookTexts.accn, f.accn)));
  if (row?.status === "ok" && row.result) return row.result as OutlookRead;
  if (row && now.getTime() - row.checkedAt.getTime() < RETRY_MS) throw Object.assign(new Error("outlook: the last read failed"), { status: 503 });
  let read: OutlookRead | null = null;
  try {
    read = await readOutlookDoc(cik, f);
    return read;
  } finally {
    // Kept either way: a good read for good, a failed one until it's worth trying again.
    const values = { cik, accn: f.accn, status: read ? "ok" : "failed", result: read, checkedAt: now };
    await db
      .insert(outlookTexts)
      .values(values)
      .onConflictDoUpdate({ target: [outlookTexts.cik, outlookTexts.accn], set: { status: values.status, result: values.result, checkedAt: now } })
      .catch(() => {});
  }
}

// ---- What to compare --------------------------------------------------------------------------

interface Sources {
  symbol: string;
  name: string | null;
  outlook: FilingRef | null;
  results: FilingRef | null;
  statements: Statement[];
  facts: Fact[];
  missing?: Missing;
}

const issueOf = (e: unknown): DataIssue => {
  const status = (e as { status?: number }).status;
  return sampleIssue(e) ?? (status === 429 ? "rate_limited" : status === 404 ? "not_found" : "upstream");
};

async function loadSources(symbol: string, lang: Lang, now: Date): Promise<Result<Sources>> {
  const db = await secDb();
  if (!db) return { ok: false, error: "not_configured" };
  const security = await getSecurity(db, symbol).catch(() => null);
  if (!security) return { ok: false, error: secMissing() };
  let filings = await getFilings(security.symbol);
  if (!filings.ok) return filings;
  // A company that files often (a bank's notes) can push last year's 10-K off the recent list.
  if (filings.data.filings.filter((f) => f.form === "10-K").length < 2 && filings.data.older.available) {
    filings = await getFilings(security.symbol, true);
    if (!filings.ok) return filings;
  }
  const cik = security.cik;
  const base = { symbol: security.symbol, name: security.name ?? null, statements: [], facts: [] };
  const tenKs = filings.data.filings.filter((f) => f.form === "10-K");
  const fetchedAt = now.toISOString();
  if (tenKs.length < 2) return { ok: true, fetchedAt, data: { ...base, outlook: null, results: null, missing: "one_10k" } };
  const [later, earlier] = tenKs;
  const [fin, segments] = await Promise.all([getFinancials(security.symbol), getSegments(security.symbol, now)]);
  if (!fin.ok) return fin;
  const years = resultYears(fin.data.annual, later.accn, later.reportDate);
  const label = (i: number | null | undefined) => (i === null || i === undefined ? null : fin.data.annual.periods[i]?.label ?? null);
  const results: FilingRef = { accn: later.accn, form: later.form, filed: later.filed, fiscal: label(years?.now), href: filingIndexUrl(cik, later.accn) };
  const outlook: FilingRef = { accn: earlier.accn, form: earlier.form, filed: earlier.filed, fiscal: label(years?.before), href: filingDocUrl(cik, earlier) };
  if (!years) return { ok: true, fetchedAt, data: { ...base, outlook, results, missing: "no_results" } };
  let read: OutlookRead;
  try {
    read = await outlookOf(db, cik, earlier, now);
  } catch (e) {
    console.error(JSON.stringify({ event: "promises_outlook_error", status: (e as { status?: number }).status ?? null, message: e instanceof Error ? e.message.slice(0, 200) : String(e) }));
    return { ok: false, error: issueOf(e) };
  }
  const statements = pickStatements(read.sentences);
  const facts = resultFacts(fin.data.annual, years, segments.ok ? segments.data.report : null, results, lang);
  const missing: Missing | undefined = read.noMdna ? "no_mdna" : !statements.length ? "no_outlook" : !facts.length ? "no_results" : undefined;
  return { ok: true, fetchedAt, data: { ...base, outlook, results, statements, facts, ...(missing ? { missing } : {}) } };
}

// ---- The store --------------------------------------------------------------------------------

interface Stored {
  claims: PromiseClaim[];
  generatedAt: string;
  model: string;
}

export interface PromisesStore {
  get(symbol: string, lang: Lang, hash: string): Promise<Stored | null>;
  put(symbol: string, lang: Lang, hash: string, value: Stored, sources: { statements: Statement[]; facts: Fact[] }): Promise<void>;
}

// Kept beside the AI explanations: the hash starts with "p:", so the two never meet.
function postgresStore(db: Db): PromisesStore {
  return {
    async get(symbol, lang, hash) {
      const [row] = await db
        .select()
        .from(explanations)
        .where(and(eq(explanations.symbol, symbol), eq(explanations.lang, lang), eq(explanations.factsHash, hash)))
        .limit(1);
      if (!row) return null;
      const body = row.body as { claims: PromiseClaim[] };
      return { claims: body.claims, generatedAt: row.createdAt.toISOString(), model: row.model };
    },
    async put(symbol, lang, hash, v, sources) {
      await db
        .insert(explanations)
        .values({ symbol, lang, factsHash: hash, body: { kind: "promises", ...sources, claims: v.claims }, model: v.model, createdAt: new Date(v.generatedAt) })
        .onConflictDoNothing();
    },
  };
}

const memory = new Map<string, Stored>();
const memoryStore: PromisesStore = {
  async get(symbol, lang, hash) {
    return memory.get(`${symbol}|${lang}|${hash}`) ?? null;
  },
  async put(symbol, lang, hash, v) {
    memory.set(`${symbol}|${lang}|${hash}`, v);
  },
};

export function promisesStore(): PromisesStore | null {
  const db = getDb();
  if (db) return postgresStore(db);
  return isDemo() ? memoryStore : null;
}

// ---- Claude -----------------------------------------------------------------------------------

export type Writer = (s: Sources & { outlook: FilingRef; results: FilingRef }, lang: Lang) => Promise<Result<PromiseClaim[]>>;

/** Asks Claude for the claims as structured output, and keeps only those that cite what we gave. */
export const claudeWriter: Writer = async (s, lang) => {
  const client = new Anthropic();
  try {
    const res = await client.beta.messages.parse({
      model: EXPLAIN_MODEL,
      max_tokens: 16000,
      // Matching sentences to given figures: medium effort keeps it within the route's minute.
      // Refusals fall back server-side.
      output_config: { effort: "medium", format: betaZodOutputFormat(PromisesSchema) },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: systemPrompt(lang),
      messages: [{ role: "user", content: userPrompt(s.symbol, s.name, s.outlook, s.results, s.statements, s.facts) }],
    });
    if (res.stop_reason === "refusal" || !res.parsed_output) {
      console.error(JSON.stringify({ event: "promises_unusable", stop: res.stop_reason }));
      return { ok: false, error: "upstream" };
    }
    const claims = acceptPromises(res.parsed_output, s.statements, s.facts);
    if (!claims.length) return { ok: false, error: "upstream" };
    return { ok: true, data: claims, fetchedAt: new Date().toISOString() };
  } catch (e) {
    const status = e instanceof Anthropic.APIError ? e.status : undefined;
    console.error(JSON.stringify({ event: "promises_error", status, message: e instanceof Error ? e.message.slice(0, 200) : String(e) }));
    const error: DataIssue = e instanceof Anthropic.RateLimitError ? "rate_limited" : e instanceof Anthropic.AuthenticationError ? "unauthorized" : "upstream";
    return { ok: false, error };
  }
};

const configured = () => !!process.env.ANTHROPIC_API_KEY;

/** Today's cap, shared with the AI explanation; an unreadable counter stops new ones (demo aside). */
async function capReached(): Promise<boolean> {
  const calls = await providerCallsToday("claude");
  if (calls === null) return !isDemo();
  return calls >= providerDailyLimit(process.env, "claude");
}

/**
 * The sentences, the figures and the stored comparison, if any; with `write`, writes one when
 * missing (unless the feature is off or today's cap is reached, which the payload says).
 */
export async function getPromises(
  symbol: string,
  lang: Lang,
  opts: { write: boolean; writer?: Writer; store?: PromisesStore | null; now?: Date } = { write: false },
): Promise<Result<PromisesPayload>> {
  const now = opts.now ?? new Date();
  const loaded = await loadSources(symbol, lang, now);
  if (!loaded.ok) return loaded;
  const s = loaded.data;
  const hasKey = configured() || !!opts.writer;
  const base: PromisesPayload = {
    symbol: s.symbol,
    lang,
    outlook: s.outlook,
    results: s.results,
    statements: s.statements,
    facts: s.facts,
    ...(s.missing ? { missing: s.missing } : {}),
    claims: null,
    generatedAt: null,
    model: null,
    canGenerate: false,
  };
  const fetchedAt = loaded.fetchedAt;
  if (s.missing || !s.outlook || !s.results) return { ok: true, fetchedAt, data: base };
  const store = opts.store === undefined ? promisesStore() : opts.store;
  if (!store) return { ok: true, fetchedAt, data: { ...base, why: "not_configured" } };

  const hash = promisesHash(s.statements, s.facts, lang);
  const stored = await store.get(s.symbol, lang, hash);
  if (stored) return { ok: true, fetchedAt, data: { ...base, ...stored, canGenerate: hasKey } };

  const capped = hasKey && (await capReached());
  const idle: PromisesPayload = { ...base, canGenerate: hasKey && !capped, ...(hasKey ? (capped ? { why: "daily_cap" as const } : {}) : { why: "not_configured" as const }) };
  if (!opts.write || !idle.canGenerate) return { ok: true, fetchedAt, data: idle };

  await recordProviderCall("claude");
  const written = await (opts.writer ?? claudeWriter)({ ...s, outlook: s.outlook, results: s.results }, lang);
  if (!written.ok) return written;
  const value: Stored = { claims: written.data, generatedAt: now.toISOString(), model: EXPLAIN_MODEL };
  await store.put(s.symbol, lang, hash, value, { statements: s.statements, facts: s.facts });
  return { ok: true, fetchedAt, data: { ...base, ...value, canGenerate: true } };
}
