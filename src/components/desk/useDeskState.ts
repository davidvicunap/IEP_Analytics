"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef } from "react";
import { LATEST_10K, modernSearch, readDesk, type DeskState, type NumberView, type FilingView, type Per, type Tab, type Years } from "@/lib/desk";
import type { Mode } from "@/lib/financialsView";
import type { SectionKey } from "@/lib/filingReader";
import type { LineKey } from "@/lib/secFinancials";
import { track } from "@/lib/track";
import { useDesk } from "./DeskContext";

export interface DeskActions {
  tab: (t: Tab, view?: NumberView | FilingView) => void;
  view: (v: NumberView | FilingView) => void;
  /** How the statements read. */
  read: (r: Partial<{ per: Per; years: Years; mode: Mode }>) => void;
  figure: (line: LineKey, back: number | "ttm") => void;
  /** Opens a 10-K in the filing panel (the latest one by default). */
  doc: (accn?: string, section?: SectionKey) => void;
  section: (s: SectionKey) => void;
  /** From a report back to the figure it was opened from, or to the list of filings. */
  up: () => void;
  close: () => void;
  other: (symbol: string | null) => void;
  /** The address of a tab, for its link. */
  href: (t: Tab) => string;
}

/**
 * What the desk shows, read from the address, and the ways to change it. A tab, a view and the
 * first thing opened in the filing panel are history entries (Back undoes them); how a table
 * reads and what the panel shows next replace the entry, so Back never replays every click.
 */
export function useDeskState(): { state: DeskState; go: DeskActions } {
  const search = useSearchParams().toString();
  const path = usePathname();
  const { lastView, rememberView } = useDesk();
  const state = useMemo(() => readDesk(search), [search]);

  // Rewrite an old address to its new form once, without a history entry.
  useEffect(() => {
    const now = modernSearch(window.location.search);
    if (now !== null) window.history.replaceState(null, "", `${window.location.pathname}${now ? `?${now}` : ""}${window.location.hash}`);
  }, [search]);
  useEffect(() => {
    if (state.tab === "numbers") rememberView("numbers", state.numbers);
    else if (state.tab === "filings") rememberView("filings", state.filings);
  }, [state, rememberView]);

  // The panel was opened from here and nothing has happened since: closing it is going back.
  const opened = useRef(false);
  useEffect(() => {
    const onPop = () => {
      opened.current = false;
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const go = useMemo<DeskActions>(() => {
    const write = (change: (p: URLSearchParams) => void, push: boolean) => {
      const p = new URLSearchParams(window.location.search);
      change(p);
      const qs = p.toString();
      const url = `${path}${qs ? `?${qs}` : ""}`;
      if (push) window.history.pushState(null, "", url);
      else window.history.replaceState(null, "", url);
    };
    const now = () => readDesk(window.location.search);
    const setTab = (p: URLSearchParams, t: Tab, view?: string) => {
      const v = view ?? (t === "numbers" || t === "filings" ? lastView(t) : undefined);
      if (t === "chart") p.delete("tab");
      else p.set("tab", t);
      if (v) p.set("view", v);
      else p.delete("view");
    };
    /** Opening the panel is a step Back undoes; moving around in it isn't. */
    const inPanel = (change: (p: URLSearchParams) => void) => {
      const s = now();
      const first = !s.line && !s.doc;
      write(change, first);
      if (first) opened.current = true;
    };
    return {
      tab: (t, view) => {
        if (t === now().tab && !view) return;
        opened.current = false;
        write((p) => setTab(p, t, view), true);
      },
      view: (v) => {
        opened.current = false;
        write((p) => p.set("view", v), true);
      },
      read: (r) => {
        opened.current = false; // going back would undo this too
        write((p) => {
          if (r.per) {
            if (r.per === "annual") p.delete("per");
            else p.set("per", r.per);
            // "Two periods back" names another date once the periods are quarters.
            p.delete("back");
          }
          if (r.years) {
            if (r.years === "10") p.delete("yrs");
            else p.set("yrs", r.years);
          }
          if (r.mode) {
            if (r.mode === "values") p.delete("as");
            else p.set("as", r.mode);
          }
        }, false);
      },
      figure: (line, back) => {
        track("figure_opened");
        inPanel((p) => {
          p.set("line", line);
          if (back === 0) p.delete("back");
          else p.set("back", String(back));
          p.delete("doc");
          p.delete("s");
        });
      },
      doc: (accn = LATEST_10K, section) => {
        track("filing_read");
        inPanel((p) => {
          p.set("doc", accn);
          if (section) p.set("s", section);
        });
      },
      section: (s) => write((p) => p.set("s", s), false),
      up: () =>
        write((p) => {
          if (p.has("doc")) {
            p.delete("doc");
            p.delete("s");
          } else {
            p.delete("line");
            p.delete("back");
          }
        }, false),
      close: () => {
        if (opened.current) {
          opened.current = false;
          window.history.back();
          return;
        }
        write((p) => ["line", "back", "doc", "s"].forEach((k) => p.delete(k)), false);
      },
      other: (symbol) =>
        write((p) => {
          if (symbol) p.set("with", symbol);
          else p.delete("with");
        }, false),
      href: (t) => {
        const p = new URLSearchParams(search);
        setTab(p, t);
        const qs = p.toString();
        return `${path}${qs ? `?${qs}` : ""}`;
      },
    };
  }, [path, search, lastView]);
  return { state, go };
}
