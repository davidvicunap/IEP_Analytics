import { boolean, date, doublePrecision, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

/**
 * US-listed securities from the SEC's company_tickers_exchange.json (public data).
 * Used for local ticker search and, later, to join SEC filings by CIK.
 */
export const securities = pgTable(
  "securities",
  {
    symbol: text("symbol").primaryKey(),
    cik: integer("cik").notNull(),
    name: text("name").notNull(),
    exchange: text("exchange"),
    // Position in the SEC list, which is ordered by market value: lower = larger company.
    rank: integer("rank"),
    // Standard Industrial Classification from the SEC "submissions" API, filled in gradually.
    sic: integer("sic"),
    sicDescription: text("sic_description"),
    sicCheckedAt: timestamp("sic_checked_at", { withTimezone: true }),
    active: boolean("active").notNull().default(true),
    source: text("source").notNull().default("SEC"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("securities_cik_idx").on(t.cik),
    index("securities_active_idx").on(t.active),
    index("securities_sic_idx").on(t.sic),
  ],
);

export type Security = typeof securities.$inferSelect;
export type NewSecurity = typeof securities.$inferInsert;

/**
 * One row per company and calendar year from SEC XBRL "frames" (every filer's value for a
 * concept in one request). Raw inputs only; ratios are computed in code so the formulas are
 * the same for a company and its peers.
 */
export const companyMetrics = pgTable(
  "company_metrics",
  {
    cik: integer("cik").notNull(),
    year: integer("year").notNull(),
    inputs: jsonb("inputs").$type<Record<string, number>>().notNull(),
    /** Per input: the concept, the filing's accession number and the period (lib/secFrames.ts FrameSource). */
    sources: jsonb("sources").$type<Record<string, { c: string; a: string; e: string; s?: string }>>(),
    /** The fiscal year's last day: flows cover the year to it, balances are dated at it. Null: stored before balances were matched to it. */
    periodEnd: text("period_end"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.cik, t.year] }), index("company_metrics_year_idx").on(t.year)],
);

export type CompanyMetrics = typeof companyMetrics.$inferSelect;

/**
 * One row per company and calendar quarter ("CY2026Q3") from SEC frames: revenue, operating and
 * net income for the condition score's direction (the last four quarters against the four before).
 */
export const companyQuarters = pgTable(
  "company_quarters",
  {
    cik: integer("cik").notNull(),
    quarter: text("quarter").notNull(),
    inputs: jsonb("inputs").$type<Record<string, number>>().notNull(),
    sources: jsonb("sources").$type<Record<string, { c: string; a: string; e: string; s?: string }>>(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.cik, t.quarter] }), index("company_quarters_quarter_idx").on(t.quarter)],
);

/**
 * The condition score as it stood after each change (lib/condition.ts): a row is added when a
 * company's score, a part, or the filings behind its figures change. Kept filing by filing.
 */
export const conditionHistory = pgTable(
  "condition_history",
  {
    cik: integer("cik").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull(),
    /** 1–10, or null when too few parts could be scored. */
    score: integer("score"),
    /** Its rank in the industry group and the group's size. */
    rank: integer("rank"),
    groupSize: integer("group_size"),
    /** Each part's decile and its measures' deciles: { profitability: { score: 7, measures: { roic: 8 } } }. */
    parts: jsonb("parts").$type<Record<string, { score: number | null; measures: Record<string, number | null> }>>().notNull(),
    /** The newest filing behind the company's own figures: accession number and period end. */
    filing: jsonb("filing").$type<{ accn: string; end: string } | null>(),
    /** The figures used: the company's fiscal year (its frame's calendar year), the last quarter, and the method's version (lib/condition.ts METHOD). */
    basis: jsonb("basis").$type<{ year: number; quarter: string | null; method?: number }>().notNull(),
  },
  (t) => [primaryKey({ columns: [t.cik, t.at] })],
);

/** Form 4 filings already read for an issuer (also failures, so they aren't retried daily). */
export const insiderFilings = pgTable(
  "insider_filings",
  {
    accn: text("accn").primaryKey(),
    issuerCik: integer("issuer_cik").notNull(),
    filed: text("filed").notNull(), // YYYY-MM-DD
    status: text("status").notNull(), // "ok" | "error"
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("insider_filings_issuer_idx").on(t.issuerCik)],
);

/** Non-derivative transactions from Form 4 filings, one row per transaction. */
export const insiderTransactions = pgTable(
  "insider_transactions",
  {
    accn: text("accn").notNull(),
    seq: integer("seq").notNull(),
    issuerCik: integer("issuer_cik").notNull(),
    ownerCik: integer("owner_cik"),
    ownerName: text("owner_name").notNull(),
    otherOwners: integer("other_owners").notNull().default(0),
    isDirector: boolean("is_director").notNull(),
    isOfficer: boolean("is_officer").notNull(),
    isTenPct: boolean("is_ten_pct").notNull(),
    officerTitle: text("officer_title"),
    date: text("date").notNull(),
    code: text("code").notNull(),
    acquired: boolean("acquired").notNull(),
    shares: doublePrecision("shares").notNull(),
    price: doublePrecision("price"),
    ownedAfter: doublePrecision("owned_after"),
    direct: boolean("direct").notNull(),
    planned: boolean("planned").notNull(),
    security: text("security").notNull(),
  },
  (t) => [uniqueIndex("insider_tx_accn_seq_idx").on(t.accn, t.seq), index("insider_tx_issuer_date_idx").on(t.issuerCik, t.date)],
);

/** When each issuer's Form 4 list was last checked, and how many filings are still unread. */
export const insiderChecks = pgTable("insider_checks", {
  issuerCik: integer("issuer_cik").primaryKey(),
  checkedAt: timestamp("checked_at", { withTimezone: true }).notNull(),
  pending: integer("pending").notNull().default(0),
});

/**
 * The last good quote we got for each symbol (FMP's own fields, as served to the page).
 * Shown, clearly labelled with its time, when FMP can't answer: quota used up, not in the
 * plan for now, or down.
 */
export const priceSnapshots = pgTable("price_snapshots", {
  symbol: text("symbol").primaryKey(),
  quote: jsonb("quote").notNull(),
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull(),
});

/**
 * One research notebook per user and stock. `owner` is the beta invite's label (each invited
 * person has their own); fields mirror lib/research.ts, the log is a JSON array, newest first.
 */
export const researchNotes = pgTable(
  "research_notes",
  {
    owner: text("owner").notNull(),
    symbol: text("symbol").notNull(),
    thesis: text("thesis").notNull().default(""),
    bull: text("bull").notNull().default(""),
    bear: text("bear").notNull().default(""),
    fairValue: doublePrecision("fair_value"),
    entry: doublePrecision("entry"),
    stop: doublePrecision("stop"),
    target: doublePrecision("target"),
    direction: text("direction").notNull().default("up"),
    reviewBy: text("review_by"), // YYYY-MM-DD
    checks: jsonb("checks").notNull().default([]),
    opened: jsonb("opened"),
    closed: jsonb("closed"),
    log: jsonb("log").notNull().default([]),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.owner, t.symbol] }), index("research_notes_owner_idx").on(t.owner, t.updatedAt)],
);

/** A person's app settings that should follow them across devices (watchlist, tags, packs…), one row per key. */
export const userPrefs = pgTable(
  "user_prefs",
  {
    owner: text("owner").notNull(), // the beta invite's label, like research notebooks
    key: text("key").notNull(),
    value: jsonb("value").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.owner, t.key] })],
);

/** AI explanations, one per stock, language and set of facts: a new filing means new facts and a new row. */
export const explanations = pgTable(
  "explanations",
  {
    symbol: text("symbol").notNull(),
    lang: text("lang").notNull(),
    factsHash: text("facts_hash").notNull(),
    body: jsonb("body").notNull(), // { facts, explanation }
    model: text("model").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.symbol, t.lang, t.factsHash] })],
);

/** Alerts raised by live theses: one row each time an alert fires, cleared when no longer true. */
export const thesisAlerts = pgTable(
  "thesis_alerts",
  {
    owner: text("owner").notNull(),
    symbol: text("symbol").notNull(),
    key: text("key").notNull(),
    kind: text("kind").notNull(),
    tone: text("tone").notNull(),
    data: jsonb("data").notNull(),
    firedAt: timestamp("fired_at", { withTimezone: true }).notNull(),
    clearedAt: timestamp("cleared_at", { withTimezone: true }),
    dismissedAt: timestamp("dismissed_at", { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.owner, t.symbol, t.key, t.firedAt] }), index("thesis_alerts_owner_idx").on(t.owner, t.symbol, t.firedAt)],
);

/**
 * Phones and browsers that receive live-thesis alerts (Web Push), per beta label. The endpoint
 * is the push service's address for one browser; a browser that subscribes again replaces it.
 */
export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    endpoint: text("endpoint").primaryKey(),
    owner: text("owner").notNull(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    lang: text("lang").notNull().default("es"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    lastSentAt: timestamp("last_sent_at", { withTimezone: true }),
  },
  (t) => [index("push_subscriptions_owner_idx").on(t.owner)],
);

/** The server's Web Push (VAPID) key pair, created once on first use unless set in env vars. One row (id 1). */
export const pushKeys = pgTable("push_keys", {
  id: integer("id").primaryKey(),
  publicKey: text("public_key").notNull(),
  privateKey: text("private_key").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Buys and sells the user logs against their theses (the track record), per beta label. */
export const trades = pgTable(
  "trades",
  {
    id: text("id").primaryKey(),
    owner: text("owner").notNull(),
    symbol: text("symbol").notNull(),
    side: text("side").notNull(), // buy | sell
    date: text("date").notNull(), // YYYY-MM-DD
    shares: doublePrecision("shares").notNull(),
    price: doublePrecision("price").notNull(),
    fees: doublePrecision("fees").notNull().default(0),
    stop: doublePrecision("stop"),
    note: text("note").notNull().default(""),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("trades_owner_idx").on(t.owner, t.symbol, t.date)],
);

/** Stock splits detected from consecutive quotes (see lib/splits.ts): one row per split. */
export const splits = pgTable(
  "splits",
  {
    symbol: text("symbol").notNull(),
    date: text("date").notNull(), // first market day at the new prices
    ratio: doublePrecision("ratio").notNull(),
    detectedAt: timestamp("detected_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.symbol, t.date] })],
);

/**
 * The daily price store (lib/dailyPrices.ts): one row per symbol and market day, as the provider
 * gave it when fetched (split-adjusted to that time; reads apply later splits). Gaps are kept.
 */
export const dailyPrices = pgTable(
  "daily_prices",
  {
    symbol: text("symbol").notNull(),
    date: date("date", { mode: "string" }).notNull(),
    open: doublePrecision("open").notNull(),
    high: doublePrecision("high").notNull(),
    low: doublePrecision("low").notNull(),
    close: doublePrecision("close").notNull(),
    volume: doublePrecision("volume").notNull(),
    source: text("source").notNull(), // "fmp" (real) or "demo" (never both for one symbol)
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.symbol, t.date] })],
);

/** Per symbol in the price store: where its days come from and the last market day asked for. */
export const priceSeries = pgTable("price_series", {
  symbol: text("symbol").primaryKey(),
  source: text("source").notNull(),
  covers: date("covers", { mode: "string" }).notNull(), // the last settled market day the provider was asked for
  refreshedAt: timestamp("refreshed_at", { withTimezone: true }).notNull(),
});

/** First-party product events (what people do, never what they hold), for the admin funnel. */
export const events = pgTable(
  "events",
  {
    id: text("id").primaryKey(),
    owner: text("owner").notNull(),
    name: text("name").notNull(),
    props: jsonb("props").notNull().default({}),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("events_at_idx").on(t.at), index("events_owner_idx").on(t.owner, t.name)],
);

/**
 * Tickers' CUSIPs, read from the SEC's fails-to-deliver files (public data) to find a company in
 * the 13F data sets. A ticker not found has no CUSIP and is looked for again a week later.
 */
export const cusips = pgTable("cusips", {
  symbol: text("symbol").primaryKey(),
  cusip: text("cusip"),
  seenOn: date("seen_on", { mode: "string" }), // the settlement date it was last listed with
  source: text("source"), // the fails-to-deliver file
  checkedAt: timestamp("checked_at", { withTimezone: true }).notNull(),
});

/** Each quarter loaded from the SEC's Form 13F data sets, or the reason it couldn't be. */
export const instQuarters = pgTable("inst_quarters", {
  period: date("period", { mode: "string" }).primaryKey(), // the quarter-end the reports are for
  file: text("file").notNull(),
  receivedFrom: date("received_from", { mode: "string" }).notNull(),
  receivedTo: date("received_to", { mode: "string" }).notNull(),
  publishedAt: timestamp("published_at", { withTimezone: true }), // the data set's Last-Modified
  managers: integer("managers"), // managers with a holdings report for the quarter
  status: text("status").notNull(), // "ok" or "failed"
  reason: text("reason"),
  processedAt: timestamp("processed_at", { withTimezone: true }).notNull(),
});

/** The CUSIPs a quarter has been read for: none held is then an answer, not a gap. */
export const instCoverage = pgTable(
  "inst_coverage",
  {
    period: date("period", { mode: "string" }).notNull(),
    cusip: text("cusip").notNull(),
  },
  (t) => [primaryKey({ columns: [t.period, t.cusip] })],
);

/** Shares each manager reports in a security at a quarter's end (options and bonds left out). */
export const instPositions = pgTable(
  "inst_positions",
  {
    period: date("period", { mode: "string" }).notNull(),
    cusip: text("cusip").notNull(),
    cik: integer("cik").notNull(),
    name: text("name").notNull(),
    shares: doublePrecision("shares").notNull(),
    value: doublePrecision("value").notNull(), // US dollars
  },
  (t) => [primaryKey({ columns: [t.period, t.cusip, t.cik] }), index("inst_positions_cusip_idx").on(t.cusip, t.period)],
);

/**
 * Management report card (lib/segments.ts): a 10-K's revenue by segment, region and product line,
 * read once from the filing's own XBRL instance (the SEC's company facts leave dimensions out).
 * A failed read is kept with its time and retried later.
 */
export const segmentReports = pgTable(
  "segment_reports",
  {
    cik: integer("cik").notNull(),
    accn: text("accn").notNull(),
    status: text("status").notNull(), // "ok" | "failed"
    result: jsonb("result"),
    checkedAt: timestamp("checked_at", { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.cik, t.accn] })],
);

/**
 * Figures a company gives in words (lib/companyKpis.ts: "Azure and other cloud services revenue
 * increased 41%"), read once from each 10-K, 10-Q and year-end press release of the last five years.
 */
export const kpiReports = pgTable(
  "kpi_reports",
  {
    cik: integer("cik").notNull(),
    accn: text("accn").notNull(),
    status: text("status").notNull(), // "ok" | "failed"
    result: jsonb("result"),
    checkedAt: timestamp("checked_at", { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.cik, t.accn] })],
);

/**
 * Management report card, promises against results (lib/promises.ts): the outlook sentences in a
 * 10-K's MD&A, read once per filing. A failed read is kept with its time and retried later.
 */
export const outlookTexts = pgTable(
  "outlook_texts",
  {
    cik: integer("cik").notNull(),
    accn: text("accn").notNull(),
    status: text("status").notNull(), // "ok" | "failed"
    result: jsonb("result"), // { sentences: string[], noMdna: boolean }
    checkedAt: timestamp("checked_at", { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.cik, t.accn] })],
);

/**
 * Filing watch (lib/filingWatch.ts): what a 10-K or 10-Q's text says (going concern, material
 * weakness, outlook and lawsuits against the same form before it), read once per filing.
 * A failed read is kept with its time and retried later.
 */
export const filingTexts = pgTable(
  "filing_texts",
  {
    cik: integer("cik").notNull(),
    accn: text("accn").notNull(),
    form: text("form").notNull(),
    filed: text("filed").notNull(), // YYYY-MM-DD
    status: text("status").notNull(), // "ok" | "failed"
    result: jsonb("result"),
    checkedAt: timestamp("checked_at", { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.cik, t.accn] })],
);

/**
 * Filing reader (lib/filingDoc.ts): a report's text, outline and tagged figures, read once from
 * sec.gov and kept for the companies in use (followed, in a notebook or with trades). The body is
 * the report as JSON, gzipped, in base64: 60 to 360 kB each. A failed read is kept and retried.
 */
export const filingDocs = pgTable(
  "filing_docs",
  {
    cik: integer("cik").notNull(),
    accn: text("accn").notNull(),
    form: text("form").notNull(),
    filed: text("filed").notNull(), // YYYY-MM-DD
    version: integer("version").notNull(), // the parser's: an older one is read again
    status: text("status").notNull(), // "ok" | "failed"
    body: text("body"),
    checkedAt: timestamp("checked_at", { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.cik, t.accn] })],
);

/** Every card and flag the watch has seen for a company, so each is announced once. */
export const watchEvents = pgTable(
  "watch_events",
  {
    cik: integer("cik").notNull(),
    key: text("key").notNull(), // "card:<id>" or "flag:<id>:<kind>"
    date: text("date").notNull(), // the card's date
    seenAt: timestamp("seen_at", { withTimezone: true }).notNull(),
    /** When it was pushed to the followers' phones; null when recorded without telling (first check, old news). */
    announcedAt: timestamp("announced_at", { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.cik, t.key] })],
);

/** When the watch job last checked a company (the first check records what's there without announcing it). */
export const watchChecks = pgTable("watch_checks", {
  cik: integer("cik").primaryKey(),
  firstAt: timestamp("first_at", { withTimezone: true }).notNull(),
  checkedAt: timestamp("checked_at", { withTimezone: true }).notNull(),
});
