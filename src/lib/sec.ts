// SEC EDGAR client. SEC data is public; the SEC asks every client to identify itself
// with a User-Agent that includes contact details, and to stay under 10 requests/second.
import type { NewSecurity } from "@/db/schema";
import { secEndpoint } from "./errorReports";
import { recordProviderFailure } from "./errorStore";
import { SampleMiss, sampleJson, usingSample } from "./secSample";

export const SEC_TICKERS_URL = "https://www.sec.gov/files/company_tickers_exchange.json";

const LISTED_EXCHANGES = new Set(["NASDAQ", "NYSE", "CBOE"]);

export function secUserAgent(env: Record<string, string | undefined> = process.env): string {
  return env.SEC_USER_AGENT?.trim() || "Investment Edge Platform https://iepanalytics.vercel.app";
}

/**
 * Parses company_tickers_exchange.json: {fields: ["cik","name","ticker","exchange"], data: [[...], ...]}.
 * Keeps exchange-listed tickers only (drops OTC and rows without an exchange). Throws on an unexpected shape.
 */
export function parseCompanyTickers(json: unknown): Omit<NewSecurity, "updatedAt">[] {
  if (!json || typeof json !== "object") throw new Error("sec: unexpected payload");
  const { fields, data } = json as { fields?: unknown; data?: unknown };
  if (!Array.isArray(fields) || !Array.isArray(data)) throw new Error("sec: missing fields/data");
  const col = (name: string) => {
    const i = fields.indexOf(name);
    if (i < 0) throw new Error(`sec: missing column ${name}`);
    return i;
  };
  const [iCik, iName, iTicker, iExchange] = [col("cik"), col("name"), col("ticker"), col("exchange")];

  const bySymbol = new Map<string, Omit<NewSecurity, "updatedAt">>();
  for (const [rank, row] of data.entries()) {
    if (!Array.isArray(row)) continue;
    const cik = Number(row[iCik]);
    const name = typeof row[iName] === "string" ? row[iName].trim() : "";
    const symbol = typeof row[iTicker] === "string" ? row[iTicker].trim().toUpperCase() : "";
    const exchange = typeof row[iExchange] === "string" ? row[iExchange].trim().toUpperCase() : "";
    if (!Number.isInteger(cik) || cik <= 0 || !name || !/^[A-Z][A-Z.\-]{0,9}$/.test(symbol)) continue;
    if (!LISTED_EXCHANGES.has(exchange)) continue;
    if (!bySymbol.has(symbol)) bySymbol.set(symbol, { symbol, cik, name, exchange, rank, active: true, source: "SEC" });
  }
  return [...bySymbol.values()];
}

export async function fetchCompanyTickers(): Promise<Omit<NewSecurity, "updatedAt">[]> {
  const res = await secFetch(SEC_TICKERS_URL, "application/json", 20_000);
  if (!res.ok) throw new Error(`sec: HTTP ${res.status}`);
  return parseCompanyTickers(await res.json());
}

// ---- Rate-limited JSON fetch ----------------------------------------------

const MIN_INTERVAL_MS = 125; // ≤ 8 requests/second per process, under the SEC's 10/s limit
let nextSlot = 0;

/** Waits for a request slot so one process never exceeds the SEC rate limit. */
async function secSlot(): Promise<void> {
  const now = Date.now();
  const at = Math.max(now, nextSlot);
  nextSlot = at + MIN_INTERVAL_MS;
  if (at > now) await new Promise((r) => setTimeout(r, at - now));
}

/** A failed SEC request, counted for /stats by the kind of file asked for (never the company). */
export async function secFailed(url: string, status: number | null): Promise<void> {
  const kind = status === 404 ? "not_found" : status === 429 ? "rate_limited" : "upstream";
  await recordProviderFailure("sec", secEndpoint(url), kind);
}

/** One request to the SEC, identified as it asks; a failed answer or no answer is counted. */
export async function secFetch(url: string, accept: string, timeoutMs: number, headers: Record<string, string> = {}): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, { headers: { ...headers, "User-Agent": secUserAgent(), Accept: accept }, cache: "no-store", signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    await secFailed(url, null);
    throw e;
  }
  if (!res.ok) await secFailed(url, res.status);
  return res;
}

export class SecHttpError extends Error {
  constructor(readonly status: number, url: string) {
    super(`sec: HTTP ${status} for ${url}`);
  }
}

/** Raw text (Form 4 XML) with the same pacing and identification as JSON requests. */
export async function secText(url: string, timeoutMs = 15_000): Promise<string> {
  if (usingSample()) throw new SampleMiss(url);
  await secSlot();
  const res = await secFetch(url, "application/xml,text/xml,*/*", timeoutMs);
  if (!res.ok) throw new SecHttpError(res.status, url);
  return res.text();
}

/**
 * Bytes of a large SEC file: `start` to `end` inclusive, or with a negative `start` and no end,
 * its last -start bytes. Answers the file's full size and when it last changed.
 */
export async function secRange(url: string, start: number, end: number | null, timeoutMs = 30_000): Promise<{ bytes: Uint8Array; size: number; modified: string | null }> {
  if (usingSample()) throw new SampleMiss(url);
  await secSlot();
  const range = start < 0 ? `bytes=${start}` : `bytes=${start}-${end ?? ""}`;
  const res = await secFetch(url, "application/octet-stream,*/*", timeoutMs, { Range: range });
  if (!res.ok) throw new SecHttpError(res.status, url);
  if (res.status !== 206) throw new Error(`sec: no byte ranges for ${url}`);
  const size = Number(res.headers.get("content-range")?.split("/")[1]);
  if (!Number.isFinite(size)) throw new Error(`sec: no size for ${url}`);
  const modified = res.headers.get("last-modified");
  return { bytes: new Uint8Array(await res.arrayBuffer()), size, modified: modified ? new Date(modified).toISOString() : null };
}

/** A byte range of a large SEC file as it arrives (`timeoutMs` covers the whole download). */
export async function secStream(url: string, start: number, end: number, timeoutMs: number): Promise<ReadableStream<Uint8Array>> {
  if (usingSample()) throw new SampleMiss(url);
  await secSlot();
  const res = await secFetch(url, "application/octet-stream,*/*", timeoutMs, { Range: `bytes=${start}-${end}` });
  if (!res.ok) throw new SecHttpError(res.status, url);
  if (res.status !== 206 || !res.body) throw new Error(`sec: no byte ranges for ${url}`);
  return res.body;
}

/** JSON from the SEC; in demo mode, the recorded sample's answer (never the network). */
export async function secJson(url: string, timeoutMs = 20_000): Promise<unknown> {
  if (usingSample()) return sampleJson(url);
  await secSlot();
  const res = await secFetch(url, "application/json", timeoutMs);
  if (!res.ok) throw new SecHttpError(res.status, url);
  return res.json();
}

// ---- Submissions: industry classification ----------------------------------

export function submissionsUrl(cik: number): string {
  return `https://data.sec.gov/submissions/CIK${String(cik).padStart(10, "0")}.json`;
}

/** SIC code and description from a submissions payload; nulls when the filer has none. */
export function parseSubmissions(json: unknown): { sic: number | null; sicDescription: string | null } {
  const d = (json ?? {}) as { sic?: unknown; sicDescription?: unknown };
  const sic = Number(d.sic);
  return {
    sic: Number.isInteger(sic) && sic > 0 ? sic : null,
    sicDescription: typeof d.sicDescription === "string" && d.sicDescription.trim() ? d.sicDescription.trim() : null,
  };
}
