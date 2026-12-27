"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { fill, useI18n } from "@/lib/i18n";
import { PAGES, commandsFor, hrefFor, lineAsked, parse, type Command } from "@/lib/commands";
import { symbolOf } from "@/lib/desk";
import { shortcutFor } from "@/lib/shortcuts";
import { track } from "@/lib/track";
import { SearchController, normalizeTerm, type SearchState } from "@/lib/search";
import { useRecent, useWatchlist } from "@/lib/watchlist";
import { ChevronRightIcon, FileTextIcon, GridIcon, KeyboardIcon, MoonIcon, SearchIcon, StarIcon, SunIcon } from "./icons";
import { openShortcuts } from "./Shortcuts";
import { applyTheme } from "./Toggles";
import { toast } from "./ui";
import { Kbd } from "./ui/kbd";

// Its own search (and cache), separate from the search boxes on the page.
let shared: SearchController | null = null;
const controller = () => (shared ??= new SearchController());

/**
 * Ctrl/⌘+K, or any letter typed on the page (`initial`): one box for going anywhere and doing
 * the common things ("KO", "MSFT dcf", "follow KO", "dark"). A company opens in the view on
 * screen. Words are matched in the browser; only company names are searched. A modal dialog with
 * a combobox: arrows move, Enter runs, Escape closes and focus returns where it was.
 */
export default function CommandPalette({ open, initial = "", onClose }: { open: boolean; initial?: string; onClose: () => void }) {
  return open ? <Palette initial={initial} onClose={onClose} /> : null;
}

function Palette({ initial, onClose }: { initial: string; onClose: () => void }) {
  const { t, lang, setLang } = useI18n();
  const P = t.palette;
  const router = useRouter();
  const path = usePathname();
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState(initial);
  const [active, setActive] = useState(0);
  const [search, setSearch] = useState<SearchState>(() => controller().state);
  // Enter pressed while the companies were still being searched: it runs with the answer.
  const [entered, setEntered] = useState(false);
  const watch = useWatchlist();
  const recent = useRecent();
  const symbol = symbolOf(path) ?? undefined;

  useEffect(() => controller().subscribe(setSearch), []);

  // Opened: remember the focus and take it (the caret after the letter that opened it); closed: give it back.
  useEffect(() => {
    const returnTo = document.activeElement as HTMLElement | null;
    const el = inputRef.current;
    el?.focus();
    el?.setSelectionRange(el.value.length, el.value.length);
    // Escape closes even before the field has the focus.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      controller().setQuery("");
      returnTo?.focus?.({ preventScroll: true });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const { rest, alt } = parse(q);
  const whole = normalizeTerm(rest || alt || "");
  // "msft azure growth": when no company has that name, the first word is looked up alone.
  const line = lineAsked(q);
  const [nobody, setNobody] = useState<string | null>(null);
  const first = !!line && nobody === whole;
  const company = first ? normalizeTerm(line.company) : whole;
  useEffect(() => controller().setQuery(company), [company]);
  useEffect(() => {
    if (search.status === "empty" && search.term === whole) setNobody(whole);
  }, [search, whole]);

  const results = search.term === company && search.status === "success" ? search.results.slice(0, 5) : [];
  const searching = !!company && (search.term !== company || search.status === "loading");
  // Recomputed when the companies found change, not on every new (equal) results array.
  const resultsKey = results.map((r) => r.symbol).join(",");
  const items = useMemo(
    () => commandsFor(q, { symbol, recent: recent.list, following: watch.list, results: results.map((r) => ({ symbol: r.symbol, name: r.name })), first }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [q, symbol, recent.list, watch.list, resultsKey, first],
  );
  useEffect(() => setActive((a) => Math.min(a, Math.max(0, items.length - 1))), [items.length]);
  useEffect(() => {
    document.getElementById(`${id}-opt-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [active, id]);

  const run = (c: Command) => {
    onClose();
    if (c.type === "stock" || c.type === "doc" || c.type === "figure" || c.type === "line") {
      if (c.type === "doc") track("filing_found");
      router.push(hrefFor(c, path, window.location.search));
    }
    else if (c.type === "page") router.push(PAGES[c.page].href);
    else if (c.type === "setting") {
      if (c.setting === "dark" || c.setting === "light") applyTheme(c.setting);
      else if (c.setting !== lang) setLang(c.setting);
    } else if (c.type === "shortcuts") openShortcuts();
    else {
      if (c.on) {
        watch.add(c.symbol);
        track("company_followed");
      } else watch.remove(c.symbol);
      toast({ message: fill(c.on ? P.followed : P.unfollowed, { s: c.symbol }) });
    }
  };

  const runRef = useRef(run);
  useEffect(() => {
    runRef.current = run;
  });
  useEffect(() => {
    if (!entered || searching) return;
    setEntered(false);
    if (items[0]) runRef.current(items[0]);
  }, [entered, searching, items]);

  const label = (c: Command): { main: string; sub?: string } => {
    if (c.type === "stock") return { main: c.keep ? c.symbol : c.vs ? [c.symbol, ...c.vs].join(", ") + ` · ${P.sections[c.section]}` : `${c.symbol} · ${P.sections[c.section]}`, sub: c.name };
    if (c.type === "doc") return { main: `${c.symbol} · ${t.filings.kindsLong[c.doc]}`, sub: c.name };
    if (c.type === "figure") return { main: `${[c.symbol, ...(c.vs ?? [])].join(", ")} · ${P.figures[c.line]}`, sub: c.name };
    if (c.type === "line") return { main: `${c.symbol} · “${c.find}”`, sub: P.findLine };
    if (c.type === "follow") return { main: fill(c.on ? P.follow : P.unfollow, { s: c.symbol }), sub: c.name };
    if (c.type === "page") return { main: P.pages[c.page] };
    if (c.type === "shortcuts") return { main: P.shortcuts };
    return { main: P.settings[c.setting] };
  };

  const keysOf = (c: Command) => shortcutFor(c, symbol);

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (items.length) setActive((a) => (a + 1) % items.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (items.length) setActive((a) => (a <= 0 ? items.length - 1 : a - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      // The first option may change with the answer ("dis": the DCF, then Disney). One picked with
      // the arrows, a command called by a word of its name ("dark"), or a company already in your
      // lists doesn't.
      const c = items[active];
      const named = !!c && !("symbol" in c && rest) && c.type !== "stock" && label(c).main.toLowerCase().split(/\s+/).includes(q.trim().toLowerCase());
      const sure = active > 0 || !searching || named || (!!c && "symbol" in c && c.type !== "follow" && [...watch.list, ...recent.list].includes(c.symbol) && c.symbol === company.toUpperCase());
      if (!sure) setEntered(true);
      else if (c) run(c);
    } else if (e.key === "Tab") {
      e.preventDefault(); // the field is the only stop in the dialog
    }
  };

  const listId = `${id}-list`;
  const status = searching ? P.searching : items.length ? fill(P.count, { n: items.length }) : q.trim() ? fill(P.empty, { q: q.trim() }) : "";

  // On <body>: the header's backdrop blur would otherwise trap a fixed overlay inside it.
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-start justify-center px-3 pt-[12vh] sm:pt-[15vh]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="absolute inset-0 bg-black/30" aria-hidden="true" />
      <div role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} className="relative w-full max-w-xl overflow-hidden rounded-xl border border-line bg-panel shadow-pop">
        <h2 id={`${id}-title`} className="sr-only">
          {P.title}
        </h2>
        <div className="relative border-b border-line">
          <SearchIcon size={18} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-label={P.label}
            aria-expanded={items.length > 0}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={items[active] ? `${id}-opt-${active}` : undefined}
            aria-describedby={`${id}-hint`}
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            value={q}
            placeholder={P.placeholder}
            onChange={(e) => {
              setQ(e.target.value);
              setActive(0);
              setEntered(false);
            }}
            onKeyDown={onKeyDown}
            className="h-14 w-full bg-transparent pl-11 pr-4 text-base outline-none placeholder:text-muted-foreground"
          />
        </div>
        <span id={`${id}-hint`} className="sr-only">
          {P.hint}
        </span>
        <span role="status" className="sr-only">
          {status}
        </span>
        <ul id={listId} role="listbox" aria-label={P.title} className="max-h-[50vh] overflow-auto p-1.5">
          {items.map((c, i) => {
            const l = label(c);
            return (
              <li
                key={`${i}-${JSON.stringify(c)}`}
                id={`${id}-opt-${i}`}
                role="option"
                aria-selected={i === active}
                aria-keyshortcuts={keysOf(c)?.join(" ")}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => run(c)}
                onMouseMove={() => active !== i && setActive(i)}
                className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-lg px-3 py-2 ${i === active ? "bg-panel-2" : ""}`}
              >
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-md border border-line text-muted-foreground" aria-hidden="true">
                  <KindIcon c={c} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{l.main}</span>
                  {l.sub && <span className="block truncate text-xs text-muted-foreground">{l.sub}</span>}
                </span>
                {/* The keys that do the same, read out with the option (aria-keyshortcuts). */}
                {keysOf(c) && (
                  <span className="hidden shrink-0 items-center gap-1 sm:flex" aria-hidden="true">
                    {keysOf(c)!.map((k, j) => (
                      <Kbd key={j} className={i === active ? "bg-background" : undefined}>
                        {k}
                      </Kbd>
                    ))}
                  </span>
                )}
                <span className="shrink-0 text-2xs text-muted-foreground">{P.kinds[c.type]}</span>
                {i === active && <ChevronRightIcon size={14} className="shrink-0 text-muted-foreground" aria-hidden="true" />}
              </li>
            );
          })}
        </ul>
        {items.length === 0 && (
          <div className="px-4 pb-4 pt-2 text-sm text-muted-foreground">
            {searching ? (
              P.searching
            ) : q.trim() ? (
              <>
                <p>{fill(P.empty, { q: q.trim() })}</p>
                <p className="mt-1 text-xs">{P.emptyHint}</p>
              </>
            ) : null}
          </div>
        )}
        <p className="hidden border-t border-line px-4 py-2 text-2xs text-muted-foreground sm:block" aria-hidden="true">
          {P.hint}
        </p>
      </div>
    </div>,
    document.body,
  );
}

function KindIcon({ c }: { c: Command }) {
  if (c.type === "follow") return <StarIcon size={15} />;
  if (c.type === "setting") return c.setting === "dark" ? <MoonIcon size={15} /> : c.setting === "light" ? <SunIcon size={15} /> : <span className="text-2xs font-semibold">{c.setting.toUpperCase()}</span>;
  if (c.type === "page") return <GridIcon size={15} />;
  if (c.type === "shortcuts") return <KeyboardIcon size={15} />;
  if (c.type === "doc") return <FileTextIcon size={15} />;
  return <span className="text-2xs font-semibold">{c.symbol.slice(0, 4)}</span>;
}
