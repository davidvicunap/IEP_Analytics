// The filings list as events: a quarter's results are one thing (the press release and the 10-Q),
// so is the yearly meeting (the proxy statement and the vote), and insider forms or note
// offerings fold into a line a month. Pure: runs in the browser and on the server.
import { formGroup, type Filing } from "./filingsShared";

export const EVENT_KINDS = ["results", "news", "meeting", "late", "insiders", "ownership", "offerings", "registration", "other"] as const;
export type EventKind = (typeof EVENT_KINDS)[number];

export interface FilingEvent {
  /** Stable: the leading filing's number, or the kind and its month. */
  id: string;
  kind: EventKind;
  /** The day it started: the press release's, for results. */
  date: string;
  /** Its filings in the order one reads them: the press release, the report, the rest. */
  filings: Filing[];
}

const DAY = 86_400_000;
const days = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / DAY;

/** A report belongs to the results published up to this long before it (banks file weeks later). */
export const REPORT_WITHIN = 60;
const MEETING_WITHIN = 100;

export const isRelease = (f: Pick<Filing, "form" | "items">) => /^8-K/.test(f.form) && f.items.includes("2.02");
const isReport = (form: string) => /^(10-KT?|10-QT?|20-F|40-F)$/.test(form);
const isVote = (f: Filing) => /^8-K/.test(f.form) && f.items.includes("5.07");
const isOffering = (form: string) => /^(424B\d|FWP|424A)$/.test(form);

function kindOf(f: Filing): EventKind {
  if (isRelease(f) || isReport(f.form) || /^(10-KT?|10-QT?|20-F|40-F)\/A$/.test(f.form)) return "results";
  if (isOffering(f.form)) return "offerings";
  if (/^NT /.test(f.form)) return "late";
  const g = formGroup(f.form);
  if (g === "current") return isVote(f) ? "meeting" : "news";
  if (g === "proxy" || /^(DEFR14A|DFAN14A|PRER14A|PRRN14A|DEFC14A|PREC14A|ARS)$/.test(f.form)) return "meeting";
  if (g === "insiders" || g === "ownership" || g === "registration") return g;
  return "other";
}

/** Kinds that arrive by the dozen: one line a month. */
const FOLDED = new Set<EventKind>(["insiders", "offerings", "ownership"]);

/** Groups a filings list (newest first) into events, newest first. */
export function filingEvents(filings: readonly Filing[]): FilingEvent[] {
  const out: FilingEvent[] = [];
  const months = new Map<string, FilingEvent>();
  const releases: FilingEvent[] = [];
  const meetings: FilingEvent[] = [];
  const reports: Filing[] = [];
  // Oldest first, so what follows joins what came before.
  for (let i = filings.length - 1; i >= 0; i--) {
    const f = filings[i];
    const kind = kindOf(f);
    const own = (): FilingEvent => {
      const e = { id: f.accn, kind, date: f.filed, filings: [f] };
      out.push(e);
      return e;
    };
    if (FOLDED.has(kind)) {
      const id = `${kind}:${f.filed.slice(0, 7)}`;
      const e = months.get(id);
      if (e) {
        e.filings.unshift(f);
        e.date = f.filed;
      } else {
        const fresh = { ...own(), id };
        out[out.length - 1] = fresh;
        months.set(id, fresh);
      }
    } else if (kind === "results") {
      if (isRelease(f)) releases.push(own());
      else reports.push(f);
    } else if (kind === "meeting") {
      const open = meetings[meetings.length - 1];
      // The vote closes a meeting; anything after it is about the next one.
      if (open && !open.filings.some(isVote) && days(open.date, f.filed) <= MEETING_WITHIN) open.filings.push(f);
      else meetings.push(own());
    } else own();
  }
  for (const f of reports) {
    // The report joins the last results published before it, if they haven't got one yet.
    const home = [...releases].reverse().find((e) => {
      const d = days(e.date, f.filed);
      return d >= 0 && d <= REPORT_WITHIN;
    });
    if (home && !home.filings.some((x) => isReport(x.form)) && isReport(f.form)) home.filings.push(f);
    else {
      // An amendment, or a report nobody announced: beside the one it corrects, else on its own.
      const base = f.form.replace(/\/A$/, "");
      const corrected = f.form.endsWith("/A") ? out.find((e) => e.kind === "results" && e.filings.some((x) => x.form === base && x.reportDate === f.reportDate)) : null;
      if (corrected) corrected.filings.push(f);
      else out.push({ id: f.accn, kind: "results", date: f.filed, filings: [f] });
    }
  }
  // The proxy statement leads its meeting.
  for (const e of meetings) e.filings.sort((a, b) => Number(b.form.startsWith("DEF 14")) - Number(a.form.startsWith("DEF 14")));
  const at = (e: FilingEvent) => e.filings[0].accepted ?? "";
  return out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : at(b).localeCompare(at(a))));
}

/** The event a filing is part of. */
export const eventOf = (filings: readonly Filing[], accn: string): FilingEvent | null => filingEvents(filings).find((e) => e.filings.some((f) => f.accn === accn)) ?? null;

/** The period a results event is about: its report's, else none (a press release's date is the day it came out). */
export const periodOf = (e: FilingEvent): { end: string; annual: boolean } | null => {
  const r = e.filings.find((f) => isReport(f.form.replace(/\/A$/, "")));
  return r?.reportDate ? { end: r.reportDate, annual: !/^10-Q/.test(r.form) } : null;
};
