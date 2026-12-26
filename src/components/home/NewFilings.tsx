"use client";

// What your companies filed since you were last here: results, news and meetings, each document a
// click from its text, and what changed in a report's words.
// Primary action: open the document. Hierarchy: company and what happened; its documents; what
// changed. Left out: insider forms and offerings (the company's own list has them), read marks.
import Link from "next/link";
import { useEffect, useState } from "react";
import { docName, kindOf } from "@/lib/filingDoc";
import { fmtDate, fmtDay } from "@/lib/format";
import { fill, useI18n } from "@/lib/i18n";
import { filedSince, readVisits, visit, type NewEvent, type TextNews, type Visits } from "@/lib/lately";
import type { SnapState } from "@/lib/snapshotClient";
import { docLabel, subjects } from "../filings/labels";
import { AlertIcon, FileTextIcon } from "../icons";
import { Skeleton } from "../ui";

const KEY = "iep.home-visit"; // "iep.visit" is the daily count (lib/track.ts)
const SHOWN = 6;

function store(v: Visits) {
  try {
    localStorage.setItem(KEY, JSON.stringify(v));
  } catch {
    // Private mode: every visit is a first one.
  }
}

/** This visit, opened when the home page shows and closed when it's left. */
function useVisit(): Visits {
  const [now] = useState(() => {
    let before: string | null = null;
    try {
      before = localStorage.getItem(KEY);
    } catch {}
    return visit(readVisits(before), new Date());
  });
  useEffect(() => {
    store(now);
    const leave = () => store({ ...now, seen: new Date().toISOString() });
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, [now]);
  return now;
}

interface Props {
  symbols: string[];
  snaps: Record<string, SnapState>;
  settled: boolean;
  /** False until the page is live: the last visit is known only to this browser. */
  live: boolean;
}

export default function NewFilings({ live, ...props }: Props) {
  const { t } = useI18n();
  if (!live) return <Waiting title={t.hub.today.filed.since} />;
  return <Since {...props} />;
}

function Waiting({ title }: { title: string }) {
  return (
    <div aria-hidden="true">
      <h3 className="mt-5 text-ui font-medium text-muted-foreground">{title}</h3>
      <Skeleton className="mt-3 h-4 w-3/4" />
      <Skeleton className="mt-2 h-8 w-1/2" />
    </div>
  );
}

function Since({ symbols, snaps, settled }: Omit<Props, "live">) {
  const { t, lang } = useI18n();
  const F = t.hub.today.filed;
  const { since } = useVisit();
  const [all, setAll] = useState(false);
  const title = since ? F.since : F.first;
  if (!settled) return <Waiting title={title} />;

  const rows = symbols.flatMap((symbol) => {
    const s = snaps[symbol];
    return s?.status === "ok" && s.data.filings.ok ? [{ symbol, events: s.data.filings.data.lately ?? [], at: s.fetchedAt }] : [];
  });
  const failed = symbols.filter((s) => {
    const r = snaps[s];
    // A company the SEC doesn't list (a fund) has nothing to file here.
    return r?.status === "error" ? r.issue !== "not_found" && r.issue !== "not_in_sample" : r?.status === "ok" && !r.data.filings.ok;
  }).length;
  const now = rows.map((r) => r.at).sort().at(-1) ?? new Date().toISOString();
  const events = filedSince(rows, since, now);
  const shown = all ? events : events.slice(0, SHOWN);
  return (
    <section aria-labelledby="hub-filed" data-testid="filed-since" data-since={since ?? ""}>
      <h3 id="hub-filed" className="mt-5 flex items-baseline justify-between gap-3 text-ui font-medium text-muted-foreground">
        {title}
        {since && events.length > 0 && <span className="text-xs font-normal tabular-nums">{fmtDay(since, lang)}</span>}
      </h3>
      {events.length === 0 ? (
        rows.length > 0 && (
          <p className="mt-1 text-sm text-muted-foreground" data-testid="filed-none">
            {since ? fill(F.none, { d: fmtDate(since, lang) }) : F.noneFirst}
          </p>
        )
      ) : (
        <ul className="mt-1 divide-y divide-border">
          {shown.map((e) => (
            <Event key={`${e.symbol}-${e.id}`} e={e} />
          ))}
        </ul>
      )}
      {events.length > shown.length && (
        <button type="button" onClick={() => setAll(true)} className="link inline-flex min-h-11 items-center text-ui sm:min-h-8">
          {fill(F.more, { n: events.length - shown.length })}
        </button>
      )}
      {failed > 0 && <p className="mt-1 text-xs text-muted-foreground">{failed === 1 ? F.failed.one : fill(F.failed.many, { n: failed })}</p>}
    </section>
  );
}

function Event({ e }: { e: NewEvent }) {
  const { t, lang } = useI18n();
  const T = t.filings;
  const base = `/stock/${encodeURIComponent(e.symbol)}`;
  const last = e.docs.map((d) => d.filed).sort().at(-1)!;
  const what = e.kind === "news" ? subjects(e.docs[0], T.items) || T.kindsLong["8-K"] : T.events[e.kind];
  return (
    <li className="py-2.5" data-event={e.kind} data-symbol={e.symbol}>
      <p className="flex items-baseline justify-between gap-3 text-sm">
        <span className="min-w-0">
          <Link href={base} prefetch={false} className="font-semibold underline-offset-4 hover:underline">
            {e.symbol}
          </Link>{" "}
          {what}
        </span>
        <span className="num shrink-0 text-xs text-muted-foreground">{fmtDay(last, lang)}</span>
      </p>
      <p className="mt-1 flex flex-wrap gap-1.5">
        {e.docs.map((d) => {
          const label = docLabel(t, d);
          return (
            <Link
              key={d.accn}
              href={`${base}?tab=filings&doc=${docName({ kind: kindOf(d), accn: d.accn })}`}
              prefetch={false}
              aria-label={fill(t.hub.today.filed.read, { s: e.symbol, f: label, d: fmtDate(d.filed, lang) })}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-border-strong bg-card px-2.5 text-ui font-medium hover:bg-muted sm:min-h-7 sm:px-2 sm:text-xs"
            >
              <FileTextIcon size={12} className="text-muted-foreground" />
              {label}
            </Link>
          );
        })}
      </p>
      {e.text && <Changed symbol={e.symbol} text={e.text} />}
    </li>
  );
}

/** "3 outlook sentences new or with other figures, 1 new about lawsuits": counts, and the way to the words themselves. */
function Changed({ symbol, text }: { symbol: string; text: TextNews }) {
  const { t } = useI18n();
  const F = t.hub.today.filed;
  const count = (n: number, w: { one: string; many: string }) => (n === 0 ? [] : [n === 1 ? w.one : fill(w.many, { n })]);
  const said = [...count(text.outlook, F.outlook), ...count(text.risks, F.risks), ...count(text.lawsuits, F.lawsuits)];
  const flags = [...(text.goingConcern ? [F.goingConcern] : []), ...(text.materialWeakness ? [F.materialWeakness] : [])];
  return (
    <div className="mt-1.5 text-xs leading-relaxed text-muted-foreground" data-testid="filed-changed">
      {flags.length > 0 && (
        <p className="flex items-center gap-1.5 font-medium text-foreground">
          <AlertIcon size={13} className="shrink-0 text-warn" />
          {flags.join(", ")}
        </p>
      )}
      <p>
        {said.length > 0 && <>{said.join(", ")}. </>}
        <Link href={`/stock/${encodeURIComponent(symbol)}?tab=filings&view=watch`} prefetch={false} className="link inline-flex min-h-11 items-center sm:min-h-0">
          {F.changed}
        </Link>
      </p>
    </div>
  );
}
