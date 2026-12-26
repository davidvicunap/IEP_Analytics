"use client";

// A filing, read in the app: a 10-K, a 10-Q, the press release, an 8-K or the proxy statement.
// Primary action: read the part you came for. Hierarchy: the text; where you are in it (the bar
// that stays on top: contents and search); which filing it is. Left out: page numbers, the
// filing's own table of contents and running headers, a toolbar of formatting options.
//
// The report arrives whole, so contents and search answer at once; only the stretch around the
// place you are at is on the page, and it grows as you scroll either way. It opens at the part
// people come for with its details still in sight; an exact place opens at that place.
import Link from "next/link";
import { useCallback, useDeferredValue, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { docName, entryAt, fold, nameOf, openingEntry, readSection, searchDoc, sectionName, isKnownSection, MAX_HITS, type DocName, type FilingDoc, type Hit, type OutlineEntry, type Place } from "@/lib/filingDoc";
import type { DocPayload, RisksPayload } from "@/lib/filingDocShared";
import { filingDocUrl, filingIndexUrl, type Filing } from "@/lib/filingsShared";
import { fmtDate } from "@/lib/format";
import { fill, useI18n } from "@/lib/i18n";
import { riskTitle } from "@/lib/riskChanges";
import { track } from "@/lib/track";
import { useResource } from "@/lib/useResource";
import { docLabel } from "../filings/labels";
import { ChevronDownIcon, ChevronUpIcon, CloseIcon, ContentsIcon, ExternalIcon, SearchIcon } from "../icons";
import { IssueNote, Segmented, Skeleton } from "../ui";
import { DocText } from "./DocText";
import RiskChanges from "./RiskChanges";
import { useDoc } from "./useDoc";

export interface ReaderProps {
  symbol: string;
  name: DocName;
  section: string | null;
  at: Place | null;
  /** Another report: the press release filed with this one, last year's. */
  onOpen: (name: string) => void;
  /** Where the reader is, for the address. */
  onSection: (s: string) => void;
  /** Beside the page, in the desk's panel. */
  compact?: boolean;
}

export default function DocReader(props: ReaderProps) {
  const { symbol, name, compact = false } = props;
  const { state, retry } = useDoc(symbol, name);
  if (state.status === "loading") return <Opening compact={compact} />;
  if (state.status === "error") return <IssueNote issue={state.issue} onRetry={retry} />;
  return <Loaded key={state.data.filing.accn} {...props} data={state.data} />;
}

/** The first opening of a report waits for the SEC: say so once it has taken a moment. */
function Opening({ compact }: { compact: boolean }) {
  const { t } = useI18n();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setSlow(true), 1200);
    return () => clearTimeout(id);
  }, []);
  return (
    <div aria-busy="true" className={compact ? "" : "max-w-[68ch]"}>
      <p role="status" className="mb-5 text-ui leading-relaxed text-muted-foreground">
        {t.reader.loading}
        {slow && ` ${t.reader.loadingFirst}`}
      </p>
      <Skeleton className="mb-3 h-5 w-48" />
      <Skeleton className="mb-6 h-9 w-full" />
      {Array.from({ length: 9 }, (_, i) => (
        <Skeleton key={i} className={`mb-3 h-4 ${i % 3 === 2 ? "w-2/3" : "w-full"}`} />
      ))}
    </div>
  );
}

/** What scrolls: the desk's panel, or the page. */
interface Scroller {
  top: () => number;
  to: (y: number) => void;
  height: () => number;
  listen: (f: () => void) => () => void;
  root: HTMLElement | null;
}
function scrollerOf(el: HTMLElement): Scroller {
  const box = el.closest<HTMLElement>("[data-scroller]");
  const on = (target: HTMLElement | Window) => (f: () => void) => {
    target.addEventListener("scroll", f, { passive: true });
    return () => target.removeEventListener("scroll", f);
  };
  if (box) return { top: () => box.scrollTop, to: (y) => box.scrollTo({ top: y }), height: () => box.scrollHeight, listen: on(box), root: box };
  const page = document.documentElement;
  return { top: () => window.scrollY, to: (y) => window.scrollTo({ top: y }), height: () => page.scrollHeight, listen: on(window), root: null };
}

/** Blocks added each time the reader nears an end of what is on the page. */
const STEP = 50;
/** After this long without scrolling, the address says where you are. */
const REST_MS = 500;

type View = "text" | "contents" | "matches";

function Loaded({ symbol, section, at, onOpen, onSection, compact = false, data }: ReaderProps & { data: DocPayload }) {
  const { t, lang } = useI18n();
  const R = t.reader;
  const { doc, filing } = data;
  const total = doc.blocks.length;

  // Where the address points: an exact place, a section, or this form's natural start.
  const asked = useMemo<{ block: number; place: Place | null }>(() => {
    if (at && at.block < total) return { block: at.block, place: at };
    return { block: (readSection(doc, section) ?? openingEntry(doc, filing.form))?.b ?? 0, place: null };
  }, [at, section, doc, filing.form, total]);

  const [win, setWin] = useState(() => (asked.place ? around(doc, asked.block) : { from: asked.block, to: Math.min(total, asked.block + STEP) }));
  const [here, setHere] = useState<Place | null>(asked.place);
  const [view, setView] = useState<View>("text");
  const [current, setCurrent] = useState<OutlineEntry | null>(() => entryAt(doc.outline, asked.block));
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [hit, setHit] = useState<number | null>(null);
  const words = useDeferredValue(query);
  const found = useMemo(() => searchDoc(doc, words), [doc, words]);

  const text = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const scroller = useRef<Scroller | null>(null);
  /** A place to bring into view once it is on the page. */
  const goal = useRef<{ block: number; row: number | null; focus: boolean } | null>(asked.place && { block: asked.block, row: asked.place.row, focus: false });
  /** Kept while blocks are added above, so the text doesn't jump; `back` then moves up to show them. */
  const hold = useRef<{ height: number; top: number; back: number } | null>(null);
  /** The section we wrote in the address ourselves: reading on isn't a request to move. */
  const wrote = useRef<string | null>(section);
  const [moves, setMoves] = useState(0);

  const barHeight = () => (bar.current?.offsetHeight ?? 0) + (scroller.current?.root ? 0 : parseInt(getComputedStyle(document.documentElement).getPropertyValue("--app-header")) || 57);

  const jump = useCallback(
    (block: number, opts: { row?: number | null; focus?: boolean } = {}) => {
      goal.current = { block, row: opts.row ?? null, focus: opts.focus ?? true };
      setView("text");
      setWin((w) => (block >= w.from && block < w.to ? w : around(doc, block)));
      setCurrent(entryAt(doc.outline, block));
      setMoves((n) => n + 1);
    },
    [doc],
  );

  // The address moved (Back, a link, another figure): follow it.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (!at && section === wrote.current) return;
    wrote.current = section;
    setHere(asked.place);
    jump(asked.block, { row: asked.place?.row, focus: false });
  }, [asked, at, section, jump]);

  useLayoutEffect(() => {
    if (text.current) scroller.current ??= scrollerOf(text.current);
  }, []);

  // Blocks added above: put the text back where it was.
  useLayoutEffect(() => {
    const s = scroller.current;
    if (!hold.current || !s) return;
    s.to(hold.current.top + s.height() - hold.current.height - hold.current.back);
    hold.current = null;
  }, [win.from]);

  // Bring the place asked for into view, below the bar; a table's row, a little lower, with what surrounds it.
  useLayoutEffect(() => {
    const g = goal.current;
    const s = scroller.current;
    if (!g || !s || view !== "text" || !text.current) return;
    const block = text.current.querySelector<HTMLElement>(`[data-b="${g.block}"]`);
    if (!block) return;
    goal.current = null;
    const el = g.row !== null ? (block.querySelector<HTMLElement>(`[data-r="${g.row}"]`) ?? block) : block;
    const rootTop = s.root?.getBoundingClientRect().top ?? 0;
    const y = el.getBoundingClientRect().top - rootTop + s.top();
    const start = g.block === 0 && g.row === null;
    s.to(start ? 0 : y - barHeight() - (g.row !== null ? 140 : 12));
    el.querySelector<HTMLElement>("[data-here]")?.scrollIntoView({ block: "nearest", inline: "center" });
    if (g.focus) block.focus({ preventScroll: true });
  }, [moves, view, win]);

  // Follow the scroll: which section this is, and more text before an end shows.
  const rest = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const state = useRef({ win, view, current, here });
  useEffect(() => {
    state.current = { win, view, current, here };
  });
  useEffect(() => {
    const s = scroller.current;
    if (!s) return;
    let frame = 0;
    let last = s.top();
    const look = () => {
      frame = 0;
      const box = text.current;
      const now = state.current;
      const up = s.top() < last;
      last = s.top();
      if (!box || now.view !== "text" || goal.current || hold.current) return;
      const edge = (s.root?.getBoundingClientRect().top ?? 0) + barHeight() + 24;
      const block = topBlock(box, edge);
      if (block !== null) {
        const e = entryAt(doc.outline, block);
        if (e !== now.current) {
          setCurrent(e);
          clearTimeout(rest.current);
          rest.current = setTimeout(() => {
            const next = e ? sectionName(doc, e) : null;
            if (!next || next === wrote.current) return;
            wrote.current = next;
            onSection(next);
          }, REST_MS);
        }
      }
      const r = box.getBoundingClientRect();
      const bottom = (s.root?.getBoundingClientRect().bottom ?? window.innerHeight) + 1200;
      if (r.bottom < bottom && now.win.to < total) setWin((w) => ({ ...w, to: Math.min(total, w.to + STEP) }));
      else if (up && r.top > edge - 900 && now.win.from > 0) {
        hold.current = { height: s.height(), top: s.top(), back: 0 };
        setWin((w) => ({ ...w, from: Math.max(0, w.from - STEP) }));
      }
    };
    const onScroll = () => {
      frame ||= requestAnimationFrame(look);
    };
    onScroll(); // a short stretch fills the view before anyone scrolls
    const off = s.listen(onScroll);
    return () => {
      off();
      cancelAnimationFrame(frame);
    };
  }, [doc, total, onSection, win]);
  useEffect(() => () => clearTimeout(rest.current), []);

  const earlier = () => {
    const s = scroller.current;
    if (!s) return;
    hold.current = { height: s.height(), top: s.top(), back: Math.round((s.root?.clientHeight ?? window.innerHeight) * 0.5) };
    setWin((w) => ({ ...w, from: Math.max(0, w.from - STEP) }));
  };

  // Contents and matches take the text's place; coming back finds it where it was.
  const left = useRef(0);
  const show = (v: View) => {
    const s = scroller.current;
    if (view === "text" && s) left.current = s.top();
    setView(v);
    if (v === "text") requestAnimationFrame(() => s?.to(left.current));
  };

  const sectionTitle = (o: OutlineEntry) => (isKnownSection(o.k) ? R.sections[o.k] : o.t);
  const openHit = (i: number) => {
    if (hit === null) track("filing_searched");
    setHit(i);
    jump(found.hits[i].block, { row: found.hits[i].row, focus: false });
  };
  const find = searching && words.trim().length >= 2 ? fold(words.trim().replace(/\s+/g, " ")) : "";

  // The risks section compares its titles with the year before, once it is on the page.
  const risks = filing.form === "10-K" ? (doc.outline.find((o) => o.k === "risks") ?? null) : null;
  const near = !!risks && risks.b >= win.from && risks.b < win.to;
  const [wantRisks, setWantRisks] = useState(near);
  if (near && !wantRisks) setWantRisks(true);
  const changes = useResource<RisksPayload>(wantRisks ? `/api/sec/doc/${encodeURIComponent(symbol)}/risks?doc=${filing.accn}` : null, { shared: true });
  const diff = changes.state.status === "ok" && "diff" in changes.state.data ? changes.state.data.diff : null;
  const marks = useMemo(() => (diff ? new Map<string, "new" | "changed">([...diff.added.map((x) => [x, "new"] as const), ...diff.changed.map((x) => [x.now, "changed"] as const)]) : null), [diff]);
  const { state: changesState, retry: retryChanges } = changes;
  const after = useMemo(() => {
    if (!risks) return null;
    const pick = (title: string) => {
      const b = doc.blocks.findIndex((x, i) => i > risks.b && riskTitle(x) === title);
      if (b >= 0) jump(b);
    };
    return { block: risks.b, node: <RiskChanges compact={compact} state={changesState} retry={retryChanges} onPick={pick} /> };
  }, [risks, doc, changesState, retryChanges, jump, compact]);

  const contents = (
    <Contents
      doc={doc}
      current={current}
      title={sectionTitle}
      onPick={(o) => {
        setHere(null);
        wrote.current = sectionName(doc, o);
        onSection(wrote.current);
        jump(o.b);
      }}
    />
  );
  const showing = view === "matches" || (searching && hit === null && words.trim().length >= 2) ? "matches" : view;

  return (
    <div data-testid="reader" data-accn={filing.accn} data-section={current ? sectionName(doc, current) : ""}>
      <Head data={data} compact={compact} onOpen={onOpen} here={current} />
      <div className={compact ? "" : "gap-10 lg:grid lg:grid-cols-[15rem_minmax(0,1fr)]"}>
        {!compact && (
          <nav aria-label={R.contentsLabel} className="sticky top-[calc(var(--app-header,57px)+1rem)] hidden max-h-[calc(100dvh-var(--app-header,57px)-2rem)] self-start overflow-y-auto pb-8 lg:block">
            {contents}
          </nav>
        )}
        <div className="min-w-0">
          <div ref={bar} className={`sticky z-10 border-b border-border bg-(--reader-bar,var(--background)) ${compact ? "top-0 -mx-5 px-3" : "top-[var(--app-header,57px)] -mx-2 px-1"}`}>
            {searching ? (
              <SearchBar
                query={query}
                onQuery={(q) => {
                  setQuery(q);
                  setHit(null);
                }}
                count={found.hits.length}
                more={found.more}
                hit={hit}
                onHit={openHit}
                onList={() => setHit(null)}
                onClose={() => {
                  setSearching(false);
                  setQuery("");
                  setHit(null);
                  if (view === "text" && hit === null) requestAnimationFrame(() => scroller.current?.to(left.current));
                }}
              />
            ) : (
              <div className="flex h-12 items-center gap-1">
                <button
                  type="button"
                  aria-expanded={view === "contents"}
                  onClick={() => show(view === "contents" ? "text" : "contents")}
                  className={`inline-flex h-11 min-w-0 flex-1 items-center gap-2 rounded-lg px-2 text-left text-ui font-medium hover:bg-muted sm:h-9 ${compact ? "" : "lg:hidden"}`}
                >
                  <ContentsIcon size={16} className="shrink-0 text-muted-foreground" />
                  <span className="sr-only">{R.contents}: </span>
                  <span className="truncate" data-testid="reader-here">
                    {current ? sectionTitle(current) : R.contents}
                  </span>
                  <ChevronDownIcon size={14} className={`shrink-0 text-muted-foreground transition-transform ${view === "contents" ? "rotate-180" : ""}`} />
                </button>
                {!compact && <p className="hidden min-w-0 flex-1 truncate px-1 text-ui font-medium lg:block">{current ? sectionTitle(current) : ""}</p>}
                <button
                  type="button"
                  onClick={() => {
                    if (view === "text" && scroller.current) left.current = scroller.current.top();
                    setView("text");
                    setSearching(true);
                  }}
                  className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-ui text-muted-foreground hover:bg-muted hover:text-foreground sm:h-9"
                >
                  <SearchIcon size={15} />
                  {R.search}
                </button>
              </div>
            )}
          </div>

          {showing === "contents" && <div className="pt-3">{contents}</div>}
          {showing === "matches" && <Matches doc={doc} hits={found.hits} more={found.more} query={words.trim()} title={sectionTitle} onPick={openHit} />}
          {searching && words.trim().length < 2 && <p className="py-3 text-xs text-muted-foreground">{R.searchHint}</p>}
          {showing === "text" && win.from > 0 && (
            <button type="button" onClick={earlier} className="link mt-3 inline-flex min-h-11 items-center gap-1 text-ui sm:min-h-8">
              <ChevronUpIcon size={14} />
              {R.earlier}
            </button>
          )}
          <article
            ref={text}
            lang="en"
            hidden={showing !== "text"}
            style={{ overflowAnchor: "none" }}
            className={`pt-4 [&:not([hidden])]:block ${compact ? "text-ui leading-6" : "text-body leading-7 [&>p]:max-w-[68ch]"}`}
          >
            <DocText blocks={doc.blocks} from={win.from} to={win.to} outline={doc.outline} here={here} find={find} marks={marks} after={after} compact={compact} />
          </article>
          {win.to >= total && showing === "text" && (
            <footer className="mt-8 space-y-2 border-t border-border pt-4 text-xs leading-relaxed text-muted-foreground">
              {doc.cut && <p>{R.cut}</p>}
              <p>{fill(R.source, { d: fmtDate(filing.filed, lang) })}</p>
            </footer>
          )}
        </div>
      </div>
    </div>
  );
}

/** The stretch to put on the page first: from the place's own heading, so a figure keeps its table's title. */
function around(doc: FilingDoc, block: number): { from: number; to: number } {
  const e = entryAt(doc.outline, block);
  const from = e && block - e.b < 12 ? e.b : Math.max(0, block - 3);
  return { from, to: Math.min(doc.blocks.length, block + STEP) };
}

/** The block under the bar: a binary search over what is on the page. */
function topBlock(box: HTMLElement, y: number): number | null {
  const list = box.querySelectorAll<HTMLElement>("[data-b]");
  let lo = 0;
  let hi = list.length - 1;
  if (hi < 0) return null;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (list[mid].getBoundingClientRect().top <= y) lo = mid;
    else hi = mid - 1;
  }
  return Number(list[lo].dataset.b);
}

function Head({ data, compact, onOpen, here }: { data: DocPayload; compact: boolean; onOpen: (name: string) => void; here: OutlineEntry | null }) {
  const { t, lang } = useI18n();
  const R = t.reader;
  const { filing, kind, event, versions, symbol, cik, doc } = data;
  const id = useId();
  const what = kind ? t.filings.kindsLong[kind] : (t.filings.forms[filing.form] ?? filing.form);
  const period = filing.reportDate && (kind === "10-K" || kind === "10-Q") ? fill(kind === "10-K" ? R.yearTo : R.quarterTo, { d: fmtDate(filing.reportDate, lang) }) : null;
  // The original is the file you are reading: an 8-K and its press release are two.
  const file = [...doc.files].reverse().find((f) => here !== null && f.b <= here.b) ?? doc.files[0];
  const original = file && file.name !== filing.primaryDocument ? filingIndexUrl(cik, filing.accn).replace(/[^/]+$/, file.name) : filingDocUrl(cik, filing);
  const pick = (f: Filing) => ({ value: f.accn, label: docLabel(t, f) });
  return (
    <header className={compact ? "pb-3" : "pb-5"}>
      {/* In the panel, its own bar names the report. */}
      {!compact && <h1 className="page-title">{fill(R.heading, { n: symbol, k: what })}</h1>}
      <p className={`leading-relaxed text-muted-foreground tabular-nums ${compact ? "text-xs" : "mt-1 text-sm"}`}>
        {period && <>{period} · </>}
        {fill(R.filed, { d: fmtDate(filing.filed, lang) })}
      </p>
      <div className={`flex flex-wrap items-center gap-x-4 gap-y-1 ${compact ? "mt-1 text-ui" : "mt-2 text-sm"}`}>
        <a href={original} target="_blank" rel="noopener noreferrer" className="link inline-flex min-h-11 items-center gap-1 sm:min-h-8">
          {R.original}
          <ExternalIcon size={13} />
        </a>
        {compact && (
          <Link href={`/stock/${encodeURIComponent(symbol)}/report?doc=${nameOf(filing)}${here ? `&s=${sectionName(doc, here)}` : ""}`} className="link inline-flex min-h-11 items-center sm:min-h-8">
            {R.fullPage}
          </Link>
        )}
      </div>
      {(versions.length > 1 || (event.length > 1 && event.length <= 4)) && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {event.length > 1 && event.length <= 4 && (
            <Segmented
              label={R.together}
              value={filing.accn}
              options={event.map(pick)}
              onChange={(a) => {
                const f = event.find((x) => x.accn === a);
                if (f && a !== filing.accn) onOpen(nameOf(f));
              }}
            />
          )}
          {versions.length > 1 && (
            <>
              <label htmlFor={id} className="sr-only">
                {R.period}
              </label>
              <select
                id={id}
                value={filing.accn}
                onChange={(e) => {
                  const f = versions.find((x) => x.accn === e.target.value);
                  if (f) onOpen(docName({ kind, accn: f.accn }));
                }}
                className="h-11 max-w-full rounded-lg border border-input bg-card px-2 text-ui sm:h-9"
              >
                {versions.map((f) => (
                  <option key={f.accn} value={f.accn}>
                    {fill(R.option, { f: docLabel(t, f), d: fmtDate(f.filed, lang) })}
                  </option>
                ))}
              </select>
            </>
          )}
        </div>
      )}
    </header>
  );
}

function Contents({ doc, current, title, onPick }: { doc: FilingDoc; current: OutlineEntry | null; title: (o: OutlineEntry) => string; onPick: (o: OutlineEntry) => void }) {
  const deep = doc.outline.some((o) => o.l === 0);
  const list = useRef<HTMLOListElement>(null);
  // Beside the text, the list follows you; opened over it, it starts where you are.
  useEffect(() => {
    const on = list.current?.querySelector<HTMLElement>("[aria-current]");
    const box = on?.closest<HTMLElement>("nav, [data-scroller]");
    if (!on || !box || box.scrollHeight <= box.clientHeight) return;
    const a = on.getBoundingClientRect();
    const b = box.getBoundingClientRect();
    if (a.top < b.top + 60 || a.bottom > b.bottom - 20) box.scrollTop += a.top - b.top - box.clientHeight / 3;
  }, [current]);
  return (
    <ol ref={list} className="-mx-2" data-testid="contents">
      {doc.outline.map((o) => {
        const on = o === current;
        return (
          <li key={o.k}>
            <button
              type="button"
              aria-current={on ? "location" : undefined}
              onClick={() => onPick(o)}
              className={`block min-h-11 w-full rounded-md py-2.5 pr-2 text-left leading-5 hover:bg-muted sm:min-h-8 sm:py-1.5 ${o.l === 2 ? `text-xs ${deep ? "pl-9" : "pl-6"}` : `text-ui font-medium ${deep && o.l === 1 ? "pl-5" : "pl-2"}`} ${on ? "bg-muted text-foreground" : o.l === 2 ? "text-muted-foreground hover:text-foreground" : ""}`}
            >
              {title(o)}
            </button>
          </li>
        );
      })}
    </ol>
  );
}

function SearchBar({ query, onQuery, count, more, hit, onHit, onList, onClose }: { query: string; onQuery: (q: string) => void; count: number; more: boolean; hit: number | null; onHit: (i: number) => void; onList: () => void; onClose: () => void }) {
  const { t } = useI18n();
  const R = t.reader;
  const step = (by: 1 | -1) => count > 0 && onHit(hit === null ? (by > 0 ? 0 : count - 1) : (hit + by + count) % count);
  const button = "grid h-11 w-10 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40 sm:h-9 sm:w-8";
  return (
    <div className="flex h-12 items-center gap-0.5">
      <SearchIcon size={15} className="ml-2 shrink-0 text-muted-foreground" />
      <input
        autoFocus
        type="search"
        lang="en"
        value={query}
        aria-label={R.searchLabel}
        placeholder={R.searchPlaceholder}
        onChange={(e) => onQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            step(e.shiftKey ? -1 : 1);
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation(); // the panel is a dialog on small screens: Esc closes the search first
            onClose();
          }
        }}
        className="h-11 min-w-0 flex-1 bg-transparent px-2 text-base outline-none placeholder:text-muted-foreground sm:h-9 sm:text-ui [&::-webkit-search-cancel-button]:hidden"
      />
      {hit !== null && (
        <button type="button" onClick={onList} title={R.allHits} aria-label={`${fill(R.hits, { i: hit + 1, n: count })}. ${R.allHits}`} className="link h-11 shrink-0 px-1.5 text-xs tabular-nums sm:h-9">
          {fill(R.hits, { i: hit + 1, n: more ? `${MAX_HITS}+` : count })}
        </button>
      )}
      <button type="button" className={button} disabled={!count} onClick={() => step(-1)} aria-label={R.previous} title={R.previous}>
        <ChevronUpIcon size={16} />
      </button>
      <button type="button" className={button} disabled={!count} onClick={() => step(1)} aria-label={R.next} title={R.next}>
        <ChevronDownIcon size={16} />
      </button>
      <button type="button" className={button} onClick={onClose} aria-label={R.closeSearch} title={R.closeSearch}>
        <CloseIcon size={15} />
      </button>
    </div>
  );
}

function Matches({ doc, hits, more, query, title, onPick }: { doc: FilingDoc; hits: Hit[]; more: boolean; query: string; title: (o: OutlineEntry) => string; onPick: (i: number) => void }) {
  const { t } = useI18n();
  const R = t.reader;
  return (
    <div className="pt-3" data-testid="matches">
      <p role="status" className="text-xs text-muted-foreground">
        {hits.length === 0 ? fill(R.noHits, { q: query }) : more ? fill(R.hitCount.more, { n: MAX_HITS }) : hits.length === 1 ? R.hitCount.one : fill(R.hitCount.many, { n: hits.length })}
      </p>
      <ol className="-mx-2 mt-1">
        {hits.map((h, i) => {
          const e = entryAt(doc.outline, h.block);
          const fresh = i === 0 || e !== entryAt(doc.outline, hits[i - 1].block);
          return (
            <li key={`${h.block}-${i}`}>
              {fresh && e && <p className="px-2 pb-1 pt-4 text-xs font-semibold">{title(e)}</p>}
              <button type="button" onClick={() => onPick(i)} className="block w-full rounded-md px-2 py-2 text-left text-ui leading-relaxed hover:bg-muted sm:py-1.5" lang="en">
                <span className="text-muted-foreground">{h.before}</span>
                <mark className="rounded-sm bg-warn-bg text-inherit">{h.match}</mark>
                <span className="text-muted-foreground">{h.after}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
