// Reads a run of a company's past reports a few at a time, newest first, until a deadline, and
// answers with what it has: ten years of filings take a few passes, and the page shows each one as
// it comes. What a report gave is kept once per filing (segment_reports, kpi_reports) for the
// companies in use; a failed read is tried again after 6 hours. Shared by lib/segmentsData.ts and
// lib/companyKpisData.ts.
import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db/client";
import { kpiReports, segmentReports } from "@/db/schema";
import { secJson, secText } from "./sec";
import { inUse } from "./filingDocData";

/** A failed read is tried again after this long. */
export const RETRY_MS = 6 * 3_600_000;
export const READ_TIMEOUT_MS = 40_000;
/** The least time between two of these requests to the SEC (it asks for under 10 a second). */
const GAP_MS = 130;

let nextAt = 0;
async function turn() {
  const at = Math.max(Date.now(), nextAt);
  nextAt = at + GAP_MS;
  if (at > Date.now()) await new Promise((r) => setTimeout(r, at - Date.now()));
}

export interface Reader {
  text: (url: string) => Promise<string>;
  json: (url: string) => Promise<unknown>;
}
/** The SEC, one request after another with a pause between them. */
export const spaced: Reader = {
  text: async (url) => (await turn(), secText(url, READ_TIMEOUT_MS)),
  json: async (url) => (await turn(), secJson(url)),
};

export interface PassOptions {
  deadline: number;
  now?: Date;
  /** Whether to store what is read; by default, when anyone uses the company. */
  keep?: boolean;
}

export interface PassResult<T> {
  got: Map<string, T>;
  /** Reports still to read, and ones that couldn't be. */
  pending: number;
  failed: number;
}

export async function readPass<T extends { v: number }, R extends { accn: string }>(
  db: Db,
  kind: "segments" | "kpis",
  cik: number,
  reports: readonly R[],
  opts: PassOptions & {
    /** Kept results of another version are read again. */
    version: number;
    atATime: number;
    /** `kept`: the result will be stored, so it needs no other cache. */
    read: (r: R, got: ReadonlyMap<string, T>, kept: boolean) => Promise<T>;
  },
): Promise<PassResult<T>> {
  const { deadline, now = new Date(), version, read } = opts;
  const table = (kind === "segments" ? segmentReports : kpiReports) as typeof segmentReports;
  const got = new Map<string, T>();
  const failed = new Set<string>();
  const accns = reports.map((r) => r.accn);
  const rows = accns.length ? await db.select().from(table).where(and(eq(table.cik, cik), inArray(table.accn, accns))) : [];
  for (const row of rows) {
    const f = row.result as T | null;
    if (row.status === "ok" && f?.v === version) got.set(row.accn, f);
    else if (row.status === "failed" && now.getTime() - row.checkedAt.getTime() < RETRY_MS) failed.add(row.accn);
  }
  const queue = reports.filter((r) => !got.has(r.accn) && !failed.has(r.accn));
  if (queue.length) {
    const keep = opts.keep ?? (await inUse(db, cik));
    const save = (accn: string, status: "ok" | "failed", result: T | null) =>
      db
        .insert(table)
        .values({ cik, accn, status, result, checkedAt: now })
        .onConflictDoUpdate({ target: [table.cik, table.accn], set: { status, result, checkedAt: now } })
        .catch((e: unknown) => console.error(JSON.stringify({ event: `${kind}_save_failed`, message: e instanceof Error ? e.message.slice(0, 200) : "unknown" })));
    let refused: unknown = null;
    await Promise.all(
      Array.from({ length: opts.atATime }, async () => {
        while (queue.length && refused === null && Date.now() < deadline) {
          const r = queue.shift()!;
          try {
            const facts = await read(r, got, keep);
            got.set(r.accn, facts);
            if (keep) await save(r.accn, "ok", facts);
          } catch (e) {
            const status = (e as { status?: number }).status;
            // The SEC asks to slow down: stop, and go on with the next request.
            if (status === 429 || status === 403) refused = e;
            else {
              failed.add(r.accn);
              if (keep) await save(r.accn, "failed", null);
            }
            console.error(JSON.stringify({ event: `${kind}_error`, status: status ?? null, message: e instanceof Error ? e.message.slice(0, 200) : String(e) }));
          }
        }
      }),
    );
    if (refused !== null && !got.size) throw refused;
  }
  return { got, pending: reports.filter((r) => !got.has(r.accn) && !failed.has(r.accn)).length, failed: failed.size };
}
