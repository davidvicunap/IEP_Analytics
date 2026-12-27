// Server-side: ratios with context for a ticker: its own 10-year history, and its industry, which is
// the condition score's own comparison (the same companies, each on its newest fiscal year), so a
// median reads the same in the ratios and in the score.
import { unstable_cache } from "next/cache";
import type { Db } from "@/db/client";
import { conditionUniverse, industryFigures, type IndustryFigure } from "./conditionData";
import { getFinancials, type FinancialsPayload } from "./financials";
import { DERIVED_KEYS, type DerivedKey } from "./metrics";
import { ensureSic } from "./peers";
import { liveCached, secDb } from "./secSample";
import {
  RATIOS, applies, businessType, computeRatios, inputsFromStatements, median, percentileRank, ratioNote,
  type BusinessType, type RatioGroup, type RatioKey, type RatioNote,
} from "./ratios";
import type { DataIssue, Result } from "./types";

export const HISTORY_YEARS = 10;
export const MIN_OWN_YEARS = 5;

export interface Comparison {
  percentile: number; // 0–100, where the latest value sits
  median: number;
  n: number;
}

export interface RatioRow {
  key: RatioKey;
  group: RatioGroup;
  better: "higher" | "lower";
  applicable: boolean;
  value: number | null; // latest fiscal year
  note: RatioNote | null;
  history: { label: string; value: number | null }[];
  own: Comparison | null; // vs its own last 10 years
  sector: (Comparison & { sicPrefix: string }) | null;
}

export interface RatiosPayload {
  symbol: string;
  cik: number;
  businessType: BusinessType;
  sic: number | null;
  sicDescription: string | null;
  period: { label: string; end: string } | null;
  peersYear: number | null;
  ratios: RatioRow[];
  /** The companies it is compared with, and where each metric of the catalogue stands among them. */
  group: { sic: string; level: 4 | 3 | 2; size: number } | null;
  industry: Partial<Record<DerivedKey, IndustryFigure>>;
  /** What to know before reading a metric (negative equity, two revenue totals). */
  notes: Partial<Record<RatioKey, RatioNote>>;
}

function compare(values: number[], x: number): Comparison | null {
  const p = percentileRank(values, x);
  const m = median(values);
  return p === null || m === null ? null : { percentile: p, median: m, n: values.length };
}

export async function buildRatios(db: Db, symbol: string): Promise<Result<RatiosPayload>> {
  const fin = await getFinancials(symbol);
  if (!fin.ok) return fin;
  return { ok: true, data: await assembleRatios(db, fin.data), fetchedAt: fin.fetchedAt };
}

/** Ratios for a company whose statements are already loaded. */
export async function assembleRatios(db: Db, fin: Pick<FinancialsPayload, "symbol" | "cik" | "annual">, load: typeof conditionUniverse = conditionUniverse): Promise<RatiosPayload> {
  const { cik, annual, symbol } = fin;

  let sicInfo: { sic: number | null; sicDescription: string | null } = { sic: null, sicDescription: null };
  try {
    sicInfo = await ensureSic(db, cik);
  } catch (e) {
    console.error(JSON.stringify({ event: "ratios_sic_error", symbol, message: e instanceof Error ? e.message : String(e) }));
  }
  const type = businessType(sicInfo.sic);

  // Without the yearly figures of other companies the ratios stand on their own.
  const lu = sicInfo.sic
    ? await load(db).catch((e: unknown) => {
        console.error(JSON.stringify({ event: "ratios_industry_error", symbol, message: e instanceof Error ? e.message : String(e) }));
        return null;
      })
    : null;
  const { group, figures } = lu ? industryFigures(lu, cik, DERIVED_KEYS) : { group: null, figures: {} };

  const inputs = inputsFromStatements(annual).slice(-HISTORY_YEARS);
  const periods = annual.periods.slice(-HISTORY_YEARS);
  const series = inputs.map(computeRatios);
  const last = inputs.length - 1;

  const ratios: RatioRow[] = RATIOS.map((r) => {
    const applicable = applies(r.key, type);
    // A ratio that doesn't fit the business (e.g. gross margin for a bank) carries no numbers.
    const history = periods.map((p, i) => ({ label: p.label, value: applicable ? series[i][r.key] : null }));
    const value = applicable && last >= 0 ? series[last][r.key] : null;
    const own = history.map((h) => h.value).filter((v): v is number => v !== null);
    const raw = applicable && last >= 0 ? ratioNote(r.key, inputs[last], type) : null;
    // The ambiguity note only explains a number that is shown; a missing value says so itself.
    const note = raw === "revenueAmbiguous" && value === null ? null : raw;
    // With two competing revenue totals the company is left out of revenue-based sector
    // comparisons, exactly like ambiguous peers are.
    const comparable = applicable && value !== null && note !== "revenueAmbiguous";
    return {
      key: r.key,
      group: r.group,
      better: r.better,
      applicable,
      value,
      note,
      history,
      own: applicable && value !== null && own.length >= MIN_OWN_YEARS ? compare(own, value) : null,
      sector: comparable && group && figures[r.key] ? { ...figures[r.key]!, sicPrefix: String(group.code) } : null,
    };
  });

  const p = periods[last];
  return {
    symbol,
    cik,
    businessType: type,
    ...sicInfo,
    period: p ? { label: p.label, end: p.end } : null,
    peersYear: group ? lu!.year : null,
    ratios,
    group: group && { sic: String(group.code), level: group.level, size: group.size },
    industry: figures,
    notes: Object.fromEntries(ratios.flatMap((r) => (r.note ? [[r.key, r.note]] : []))),
  };
}

class RatiosError extends Error {
  constructor(readonly kind: DataIssue) {
    super(`ratios:${kind}`);
  }
}

// Only successful payloads are cached: an error is thrown out of the cache and turned back
// into a Result, so a transient SEC failure isn't remembered for hours.
async function loadRatios(symbol: string): Promise<{ data: RatiosPayload; fetchedAt: string }> {
  const db = await secDb();
  if (!db) throw new RatiosError("not_configured");
  const r = await buildRatios(db, symbol);
  if (!r.ok) throw new RatiosError(r.error);
  return { data: r.data, fetchedAt: r.fetchedAt };
}

const cachedRatios = liveCached(loadRatios, unstable_cache(loadRatios, ["sec-ratios-v3"], { revalidate: 21_600, tags: ["sec"] }));

export async function getRatios(symbol: string): Promise<Result<RatiosPayload>> {
  try {
    const { data, fetchedAt } = await cachedRatios(symbol);
    return { ok: true, data, fetchedAt };
  } catch (e) {
    if (e instanceof RatiosError) return { ok: false, error: e.kind };
    console.error(JSON.stringify({ event: "ratios_error", symbol, message: e instanceof Error ? e.message : String(e) }));
    return { ok: false, error: "upstream" };
  }
}
