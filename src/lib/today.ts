// The hub's Today panel, pure and tested: which of your companies moved most today, and whose
// results are due in the next two weeks (FMP's calendar when it has the date, otherwise the
// SEC estimate, labelled as one).

/** How many of your companies the movers list shows. */
export const MOVERS_SHOWN = 5;
/** Results this many days ahead (today included) are listed. */
export const RESULTS_DAYS = 14;
/** SEC estimates this close are checked against FMP's calendar (an estimate can be a week off). */
export const CHECK_LISTED_DAYS = 21;

const DAY = 86_400_000;
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);

/** The largest moves first (up or down), ties by symbol; only priced companies. */
export function movers<T extends { symbol: string; changePercent: number | null }>(rows: readonly T[], n = MOVERS_SHOWN): T[] {
  return rows
    .filter((r) => r.changePercent !== null && Number.isFinite(r.changePercent))
    .sort((a, b) => Math.abs(b.changePercent!) - Math.abs(a.changePercent!) || a.symbol.localeCompare(b.symbol))
    .slice(0, n);
}

export type ResultsDate = { symbol: string; date: string; kind: "listed" | "estimated" };

/** Results from today to `RESULTS_DAYS` ahead, soonest first, with how many days away. */
export function resultsWithin(rows: readonly ResultsDate[], today: string, days = RESULTS_DAYS): (ResultsDate & { days: number })[] {
  return rows
    .map((r) => ({ ...r, days: daysBetween(today, r.date) }))
    .filter((r) => r.days >= 0 && r.days <= days)
    .sort((a, b) => a.date.localeCompare(b.date) || a.symbol.localeCompare(b.symbol));
}

/** An SEC estimate close enough that FMP's calendar is asked for the listed date. */
export const worthChecking = (estimate: string, today: string) => {
  const d = daysBetween(today, estimate);
  return d >= -2 && d <= CHECK_LISTED_DAYS;
};
