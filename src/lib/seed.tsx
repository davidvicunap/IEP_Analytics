"use client";

// Data the server already read for this request (the user's notebooks and trades on the home
// page), handed to `useResource` so the first paint shows it instead of a skeleton that later
// changes size. Per request through React context, never a module-level cache: one person's
// data can't reach another person's page.
import { createContext, useContext } from "react";
import type { ViewResult } from "./resource";
import type { DataSource, QuoteEntry } from "./types";

export type Seeds = Record<string, ViewResult<unknown>>;

const SeedContext = createContext<Seeds>({});

export function SeedProvider({ seeds, children }: { seeds: Seeds; children: React.ReactNode }) {
  return <SeedContext.Provider value={seeds}>{children}</SeedContext.Provider>;
}

/** The server's answer for `url` in this request, if it read one. */
export function useSeed<T>(url: string): ViewResult<T> | undefined {
  return useContext(SeedContext)[url] as ViewResult<T> | undefined;
}

/** Quotes the server read with the page (the hub's companies), for `useQuotes` to start from. */
export interface QuoteSeed {
  source: DataSource;
  entries: QuoteEntry[];
}

const QuoteSeedContext = createContext<QuoteSeed | null>(null);

export function QuoteSeedProvider({ seed, children }: { seed: QuoteSeed | null; children: React.ReactNode }) {
  return <QuoteSeedContext.Provider value={seed}>{children}</QuoteSeedContext.Provider>;
}

export function useQuoteSeed(): QuoteSeed | null {
  return useContext(QuoteSeedContext);
}
