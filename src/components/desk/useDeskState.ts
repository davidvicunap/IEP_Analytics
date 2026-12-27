"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef } from "react";
import { modernSearch, readDesk, type DeskState, type NumberView, type FilingView, type Per, type Tab, type Years } from "@/lib/desk";
import type { Mode } from "@/lib/financialsView";
import { docName, placeText, type Place } from "@/lib/filingDoc";
import { linesOfChart, writeVs, type ChartAsk, type LineId } from "@/lib/metricSeries";
import type { AxisKind } from "@/lib/segments";
import { track } from "@/lib/track";
import { useDesk } from "./DeskContext";

export interface DeskActions {
  tab: (t: Tab, view?: NumberView | FilingView) => void;
  view: (v: NumberView | FilingView) => void;
  /** How the statements read. */
  read: (r: Partial<{ per: Per; years: Years; mode: Mode }>) => void;
  /** How the segments view breaks revenue down. */
  by: (kind: AxisKind) => void;
  /** Charts a line above its table, or closes the chart. The companies beside it stay. */
  chart: (line: LineId | null) => void;
  /** The words from the command box named this line (or none): charts it in their place. */
  found: (line: LineId | null, asChange: boolean) => void;
  /** The lines beside the charted one. */
  vs: (vs: ChartAsk["vs"]) => void;
  figure: (line: LineId, back: number | "ttm") => void;
  /** Opens a report in the filing panel (`docName`), at a section or an exact place. */
  doc: (name: string, where?: { section?: string; at?: Place }) => void;
  /** Moves around in the open report. */
  section: (s: string) => void;
  /** From a report back to the figure it was opened from, or to the list of filings. */
  up: () => void;
  close: () => void;
  other: (symbol: string | null) => void;
  /** The address of a tab, for its link. */
  href: (t: Tab) => string;
}

/**
 * What the desk shows, read from the address, and the ways to change it. A tab, a view, opening
 * the filing panel and each report opened in it are history entries (Back undoes them); how a
 * table reads, another figure and where you are in a report replace the entry, so Back never
 * replays every click.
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
  /** The report was opened from its figure and nothing has happened since: returning to the figure is going back. */
  const fromFigure = useRef(false);
  useEffect(() => {
    const onPop = () => {
      opened.current = false;
      fromFigure.current = false;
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
      by: (kind) => {
        opened.current = false;
        write((p) => p.set("by", kind), false);
      },
      chart: (line) => {
        opened.current = false;
        const { chart } = now();
        if (line) track("line_charted");
        write((p) => {
          if (!line) return ["m", "vs"].forEach((k) => p.delete(k));
          p.set("m", line);
        }, !chart && line !== null);
      },
      found: (line, asChange) =>
        write((p) => {
          p.delete("find");
          if (!line) return;
          track("line_charted");
          p.set("m", line);
          p.delete("vs");
          if (asChange) p.set("as", "growth");
          else if (p.get("as") === "growth") p.delete("as");
        }, false),
      vs: (vs) => {
        opened.current = false;
        const s = now();
        if (s.chart && linesOfChart("", { ...s.chart, vs }).length > linesOfChart("", s.chart).length) track("line_compared");
        write((p) => {
          const text = writeVs(vs);
          if (text) p.set("vs", text);
          else p.delete("vs");
        }, false);
      },
      figure: (line, back) => {
        track("figure_opened");
        inPanel((p) => {
          p.set("line", line);
          if (back === 0) p.delete("back");
          else p.set("back", String(back));
          ["doc", "s", "at"].forEach((k) => p.delete(k));
        });
      },
      doc: (name, where) => {
        track(where?.at ? "figure_in_filing" : "filing_read");
        const s = now();
        const change = (p: URLSearchParams) => {
          p.set("doc", name);
          if (where?.section) p.set("s", where.section);
          else p.delete("s");
          if (where?.at) p.set("at", placeText(where.at));
          else p.delete("at");
        };
        const other = s.doc ? docName(s.doc) !== name : s.line !== null;
        if (!other) return inPanel(change);
        opened.current = false;
        fromFigure.current = !s.doc;
        write(change, true);
      },
      section: (s) =>
        write((p) => {
          p.set("s", s);
          p.delete("at");
        }, false),
      up: () => {
        if (fromFigure.current && now().doc) {
          fromFigure.current = false;
          window.history.back();
          return;
        }
        write((p) => {
          if (p.has("doc")) {
            ["doc", "s", "at"].forEach((k) => p.delete(k));
          } else {
            p.delete("line");
            p.delete("back");
          }
        }, false);
      },
      close: () => {
        if (opened.current) {
          opened.current = false;
          window.history.back();
          return;
        }
        write((p) => ["line", "back", "doc", "s", "at"].forEach((k) => p.delete(k)), false);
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
