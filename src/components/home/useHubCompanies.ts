"use client";

// Your companies in one order: your notebooks, what you hold and what you follow. The desk reads
// the list alone (useCompanies, no prices); the hub's two views (the list, and Today beside it)
// add prices and SEC summaries. Every source is shared (seeded resources, the quote cache, one
// batch request per list), so a second reader costs no request.
import { useMemo, useState } from "react";
import { companyRows } from "@/lib/companies";
import { BENCHMARKS } from "@/lib/dashboard";
import { useNotes } from "@/lib/researchClient";
import { useSnapshots } from "@/lib/snapshotClient";
import { useSymbolInfo } from "@/lib/symbolsClient";
import { book, positions } from "@/lib/trades";
import { useTrades } from "@/lib/tradesClient";
import { useQuotes } from "@/lib/useQuotes";
import { useHydrated, useWatchlist } from "@/lib/watchlist";

/** Today in this browser's time zone (YYYY-MM-DD). */
export const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

const NONE: string[] = [];

/** The companies and where they come from; no prices asked for. */
export function useCompanies(initialFollowed: string[] | null) {
  const notesRes = useNotes();
  const notes = notesRes.state.status === "ok" ? notesRes.state.data : notesRes.state.status === "loading" ? (notesRes.state.previous?.data ?? null) : null;
  const tradesRes = useTrades();
  const trades = tradesRes.state.status === "ok" ? tradesRes.state.data : tradesRes.state.status === "loading" ? (tradesRes.state.previous?.data ?? null) : null;
  const info = useSymbolInfo(useMemo(() => [...new Set((trades ?? []).map((x) => x.symbol))], [trades]));
  const ledger = useMemo(() => book(trades ?? [], info.splits), [trades, info.splits]);
  const open = useMemo(() => positions(ledger.open), [ledger]);
  const held = useMemo(() => open.map((p) => p.symbol), [open]);

  const local = useWatchlist().list;
  const hydrated = useHydrated();
  // The server render and hydration use the list this browser last mirrored to a cookie. Without
  // one (a first visit, almost always with nothing followed) the rows the server knows go out at
  // once, and any followed only here are added below them once the page is live.
  const followed = hydrated ? local : (initialFollowed ?? NONE);
  // Notebooks first (in their order), then stocks held without one, then those only followed.
  const rows = useMemo(() => companyRows({ notes: (notes ?? []).map((n) => n.symbol), held, followed }), [notes, held, followed]);
  const symbols = useMemo(() => rows.map((r) => r.symbol), [rows]);
  const ready = !!notes && (!!trades || tradesRes.state.status === "error");
  return { notesRes, notes, tradesRes, trades, info, ledger, open, hydrated, followed, rows, symbols, ready };
}

export function useHubCompanies(initialFollowed: string[] | null) {
  const list = useCompanies(initialFollowed);
  const { symbols, ready } = list;
  // SPY and QQQ are priced in the same request: the day's market line and the summary's comparison.
  const priced = useMemo(() => [...new Set([...symbols, ...BENCHMARKS])], [symbols]);
  const q = useQuotes(priced, { enabled: ready && symbols.length > 0 });
  const snaps = useSnapshots(symbols, ready);
  const [today] = useState(localToday);
  return { ...list, priced, q, snaps, today };
}
