// What a company has filed lately, for the home page: its results, news and meetings of the last
// weeks as events, with what changed in a report's text. Pure; built on the server from the
// filings list and the filing watch's stored checks.
import { readable } from "./filingDoc";
import { filingEvents, periodOf, type EventKind } from "./filingEvents";
import type { Filing } from "./filingsShared";
import type { TextResult } from "./filingWatch";

/** How far back the home page can look: someone away for longer sees these weeks. */
export const LATELY_DAYS = 45;
/** On a first visit there is no "since": this many days are shown. */
export const FIRST_VISIT_DAYS = 14;
const MAX_EVENTS = 8;
const DAY = 86_400_000;

export interface LatelyDoc {
  accn: string;
  form: string;
  items: string[];
  filed: string;
  /** When the SEC took it (UTC), if its list says. */
  accepted: string | null;
}

/** How a report's text differs from the same form before it: how many sentences or risks. */
export interface TextNews {
  accn: string;
  /** Sentences about what the company expects that are new or carry other figures. */
  outlook: number;
  lawsuits: number;
  /** Risk titles new or reworded (10-Ks). */
  risks: number;
  /** The report doubts the company can go on, or says its controls failed. */
  goingConcern: boolean;
  materialWeakness: boolean;
}

export interface LatelyEvent {
  id: string;
  kind: EventKind;
  docs: LatelyDoc[];
  period: { end: string; annual: boolean } | null;
  text: TextNews | null;
}

const LISTED = new Set<EventKind>(["results", "news", "meeting", "late"]);

export function textNews(accn: string, r: TextResult): TextNews | null {
  const n: TextNews = {
    accn,
    outlook: r.outlook ? r.outlook.added.length + r.outlook.changed.length : 0,
    lawsuits: r.lawsuits?.length ?? 0,
    risks: r.risks ? r.risks.added + r.risks.changed : 0,
    goingConcern: r.goingConcern !== null,
    materialWeakness: r.materialWeakness !== null,
  };
  return n.outlook || n.lawsuits || n.risks || n.goingConcern || n.materialWeakness ? n : null;
}

/** The documents among the last weeks' filings whose text may have been checked. */
export const latelyFilings = (filings: readonly Filing[], today: string): Filing[] => {
  const from = new Date(Date.parse(today) - LATELY_DAYS * DAY).toISOString().slice(0, 10);
  return filings.filter((f) => f.filed >= from && f.filed <= today);
};

/** The last weeks' events, newest first, with the documents that open in the app. */
export function lately(filings: readonly Filing[], texts: ReadonlyMap<string, TextResult>, today: string): LatelyEvent[] {
  const fresh = new Set(latelyFilings(filings, today).map((f) => f.accn));
  if (!fresh.size) return [];
  const out: LatelyEvent[] = [];
  // Grouped over a longer stretch, so a 10-Q just filed finds the press release that came weeks before.
  const from = new Date(Date.parse(today) - (LATELY_DAYS + 120) * DAY).toISOString().slice(0, 10);
  for (const e of filingEvents(filings.filter((f) => f.filed >= from))) {
    if (!LISTED.has(e.kind)) continue;
    const docs = e.filings.filter((f) => fresh.has(f.accn) && readable(f));
    if (!docs.length) continue;
    const checked = docs.find((f) => texts.has(f.accn));
    out.push({
      id: e.id,
      kind: e.kind,
      docs: docs.map((f) => ({ accn: f.accn, form: f.form, items: f.items, filed: f.filed, accepted: f.accepted ?? null })),
      period: e.kind === "results" ? periodOf(e) : null,
      text: checked ? textNews(checked.accn, texts.get(checked.accn)!) : null,
    });
  }
  return out.slice(0, MAX_EVENTS);
}

// ---- Since the last visit ------------------------------------------------------------------------

/** The visits this browser remembers: when the home page was last on screen, and when the visit before ended. */
export interface Visits {
  seen: string;
  since: string | null;
}

/** Away for longer than this, coming back is a new visit. */
export const VISIT_GAP_MS = 4 * 3_600_000;

export function readVisits(raw: string | null): Visits | null {
  try {
    const v = JSON.parse(raw ?? "null") as Partial<Visits> | null;
    if (!v || typeof v.seen !== "string" || Number.isNaN(Date.parse(v.seen))) return null;
    return { seen: v.seen, since: typeof v.since === "string" && !Number.isNaN(Date.parse(v.since)) ? v.since : null };
  } catch {
    return null;
  }
}

/** The visits after looking at the home page now: a long time away starts a new visit, counted from the end of the last. */
export function visit(before: Visits | null, now: Date): Visits {
  const seen = now.toISOString();
  if (!before) return { seen, since: null };
  return now.getTime() - Date.parse(before.seen) > VISIT_GAP_MS ? { seen, since: before.seen } : { seen, since: before.since };
}

const newYorkDay = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));

export type NewEvent = LatelyEvent & { symbol: string };

/**
 * Each company's events with something filed after `since` (or in the two weeks before `now`
 * on a first visit), newest first, keeping only the new documents.
 */
export function filedSince(rows: readonly { symbol: string; events: readonly LatelyEvent[] }[], since: string | null, now: string): NewEvent[] {
  const start = since ?? new Date(Date.parse(now) - FIRST_VISIT_DAYS * DAY).toISOString();
  const day = newYorkDay(start);
  // Without the hour, a filing of the day you left could be from before or after: shown.
  const fresh = (d: LatelyDoc) => (d.accepted ? Date.parse(d.accepted) > Date.parse(start) : d.filed >= day);
  const when = (e: LatelyEvent) => e.docs.map((d) => d.accepted ?? d.filed).sort().at(-1)!;
  return rows
    .flatMap(({ symbol, events }) =>
      events.flatMap((e): NewEvent[] => {
        const docs = e.docs.filter(fresh);
        return docs.length ? [{ ...e, symbol, docs, text: e.text && docs.some((d) => d.accn === e.text!.accn) ? e.text : null }] : [];
      }),
    )
    .sort((a, b) => when(b).localeCompare(when(a)) || a.symbol.localeCompare(b.symbol));
}
