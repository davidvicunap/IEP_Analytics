// What an error report may carry, and nothing more. Reports from the browser and the server are
// reduced to a route pattern (/stock/[symbol], never the ticker), the error's name, a message with
// tickers, numbers, quoted text, addresses and links taken out, and the top frame of our own code.
// Provider failures are named by endpoint (an API path or an SEC file kind), never by company.
// Pure and tested; the store is errorStore.ts.

export type ErrorSide = "server" | "browser";
/** error: thrown and not caught; rejection: a promise nobody handled; boundary: a page's error screen; request: the server's render or route. */
export type ErrorKind = "error" | "rejection" | "boundary" | "request";
export const ERROR_KINDS: readonly ErrorKind[] = ["error", "rejection", "boundary", "request"];

export interface ErrorReport {
  side: ErrorSide;
  kind: ErrorKind;
  route: string;
  name: string;
  message: string;
  /** Our bundle's file and line (no host, no query), when the stack has one. */
  frame: string | null;
}

const MAX_MESSAGE = 160;
// Upper-case words that are code, not companies.
const KEEP_CAPS = new Set(["API", "CSS", "DOM", "FMP", "HTML", "HTTP", "HTTPS", "ID", "JSON", "JS", "SEC", "SSR", "SVG", "UI", "URL", "UTC", "UTF", "XML", "CORS", "ABORT", "GET", "POST", "PUT"]);

/** One line, at most 160 characters, with anything that could name a company, a person or an amount replaced. */
export function scrubMessage(raw: unknown): string {
  const text = typeof raw === "string" ? raw : raw instanceof Error ? raw.message : "";
  const line = text.split("\n")[0].trim();
  return line
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, "<url>")
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "<email>")
    .replace(/"[^"]*"|'[^']*'|`[^`]*`|“[^”]*”/g, "<text>")
    .replace(/\/(?:stock|canvas|api)\/[^\s)]+/g, (m) => routePattern(m))
    .replace(/\b[A-Z]{1,5}(?:[.-][A-Z]{1,2})?\b/g, (m) => (KEEP_CAPS.has(m) ? m : "<symbol>"))
    .replace(/[-+$€]?\d[\d,._]*%?/g, "<n>")
    .replace(/\s+/g, " ")
    .slice(0, MAX_MESSAGE);
}

/** The error's class name when it looks like one (TypeError, ChunkLoadError…); "Error" otherwise. */
export function errorName(raw: unknown): string {
  const name = raw instanceof Error ? raw.name : typeof raw === "string" ? raw : "";
  return /^[A-Z][A-Za-z]{1,40}$/.test(name) ? name : "Error";
}

// The app's own path words (pages and API routes); any other segment is data (a ticker, an id).
const PATH_WORDS = new Set(
  "api beta canvas comps cron earnings events errors explain filings financials fx health history insiders kpis methodology move movers offline portfolio prefs prices push quality quarter quotes ratios report research scores screener search sec sec-metrics securities size snapshot snapshots sparklines stats stock symbols test theses trades valuation verdict watchlist".split(" "),
);

/** A path as its pattern: /stock/MSFT/report → /stock/[symbol]/report; any segment that isn't one of the app's words becomes [id]. */
export function routePattern(path: string): string {
  const parts = path.split(/[?#]/)[0].split("/").filter(Boolean);
  const out = parts.map((p, i) => (i === 1 && parts[0] === "stock" ? "[symbol]" : PATH_WORDS.has(p) ? p : "[id]"));
  return "/" + out.join("/");
}

/** The first frame from our own bundle (/_next/… in the browser, .next/server/… on the server), file:line:col without host or query; null if none. */
export function topFrame(stack: unknown): string | null {
  if (typeof stack !== "string") return null;
  const m = stack.match(/(?:\/_next\/|\.next\/server\/)[\w.\[\]()@+-]+(?:\/[\w.\[\]()@+-]+)*?\.js(?:\?[^:\s)]*)?:\d+:\d+/);
  return m ? m[0].replace(/\?[^:]*/, "") : null;
}

/** A report sent by the browser, checked and scrubbed again here (never trusted as sent). */
export function cleanReport(raw: unknown): ErrorReport | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const kind = ERROR_KINDS.includes(r.kind as ErrorKind) && r.kind !== "request" ? (r.kind as ErrorKind) : null;
  if (!kind || typeof r.route !== "string" || typeof r.message !== "string") return null;
  const message = scrubMessage(r.message);
  if (!message) return null;
  return { side: "browser", kind, route: routePattern(r.route.slice(0, 200)), name: errorName(typeof r.name === "string" ? r.name : ""), message, frame: topFrame(typeof r.frame === "string" ? r.frame : null) };
}

/** Noise a report would only repeat: other sites' scripts (no detail), extensions, a benign browser warning. */
export function isNoise(message: string, source?: string | null): boolean {
  if (/^Script error\.?$/i.test(message.trim())) return true;
  if (/ResizeObserver loop/i.test(message)) return true;
  return !!source && /^(chrome|moz|safari)(-web)?-extension:/.test(source);
}

/** The SEC file a request asked for, by kind: never a CIK, an accession number or a company. */
export function secEndpoint(url: string): string {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return "other";
  }
  const p = u.pathname;
  if (p.startsWith("/submissions/")) return "submissions";
  if (p.startsWith("/api/xbrl/companyfacts/")) return "companyfacts";
  if (p.startsWith("/api/xbrl/companyconcept/")) return "companyconcept";
  if (p.startsWith("/api/xbrl/frames/")) return "frames";
  if (p.startsWith("/Archives/edgar/data/")) return p.endsWith(".xml") ? "archives-xml" : p.endsWith("index.json") ? "archives-index" : "archives";
  if (p.startsWith("/files/company_tickers")) return "company-tickers";
  if (p.startsWith("/cgi-bin/")) return "cgi-bin";
  if (p.includes("form-13f-data-sets")) return "13f-data-sets";
  if (p.includes("fails-deliver-data")) return "fails-to-deliver";
  return "other";
}

/** Answers that are expected and shown as such (not in the plan, nothing filed): counted apart from real failures. */
export const EXPECTED_FAILURES = new Set(["plan_restricted", "not_found"]);

export interface FailureCount {
  provider: "fmp" | "sec";
  endpoint: string;
  kind: string;
  count: number;
}

export interface ErrorCount extends ErrorReport {
  count: number;
}

/** Real failures first, then most frequent. */
export function sortFailures(rows: FailureCount[]): FailureCount[] {
  return [...rows].sort((a, b) => +EXPECTED_FAILURES.has(a.kind) - +EXPECTED_FAILURES.has(b.kind) || b.count - a.count || a.provider.localeCompare(b.provider) || a.endpoint.localeCompare(b.endpoint));
}

export const sortErrors = (rows: ErrorCount[]): ErrorCount[] => [...rows].sort((a, b) => b.count - a.count || a.route.localeCompare(b.route) || a.message.localeCompare(b.message));
