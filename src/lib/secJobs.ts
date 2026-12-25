// Background jobs for sector data, shared by the build script and the daily cron.
import type { Db } from "@/db/client";
import { backfillSic, latestMetricsYear, metricsComplete, missingPastYear, newerYearDue, refreshCompanyMetrics, refreshCompanyQuarters } from "./peers";
import { snapshotConditions } from "./conditionData";
import { readNetIncomes } from "./netIncome";

const METRICS_STALE_MS = 7 * 24 * 60 * 60 * 1000;

/** Time kept for scoring everyone after the last step. */
const SCORING_MS = 8_000;

/**
 * The SEC figures, one step at a time while the run has time left (always at least one), in this
 * order: the yearly peer inputs when older than a week (or missing the newest figures); the year
 * after, for the companies that have already reported it; the year before the reference year (the
 * screener's Piotroski F); net income from the annual reports where the frames gave another filing's,
 * for those years; the quarters the condition score's direction reads (two a step); one more past
 * year for the score's history and track record; net income for the past years. Then it records the
 * condition scores that changed, and fills SIC codes with the time left.
 */
export async function runSectorJobs(
  db: Db,
  budgetMs: number,
  refresh: typeof refreshCompanyMetrics = refreshCompanyMetrics,
  quarters: typeof refreshCompanyQuarters = refreshCompanyQuarters,
  snapshot: typeof snapshotConditions = snapshotConditions,
  now = new Date(),
  netIncomes: typeof readNetIncomes = readNetIncomes,
) {
  const started = Date.now();
  const out: Record<string, unknown> = {};
  const left = () => budgetMs - (Date.now() - started);
  /** Does the next thing due; false once nothing is. */
  const step = async (): Promise<boolean> => {
    const latest = await latestMetricsYear(db);
    if (!latest || now.getTime() - latest.updatedAt.getTime() > METRICS_STALE_MS || !(await metricsComplete(db, latest.year))) {
      out.metrics = await refresh(db, now);
      return true;
    }
    out.metrics ??= { fresh: true, year: latest.year };
    if (!("newerYear" in out) && (await newerYearDue(db, latest.year, now))) {
      out.newerYear = await refresh(db, now, undefined, latest.year + 1);
      return true;
    }
    if (!(await metricsComplete(db, latest.year - 1))) {
      out.priorYear = await refresh(db, now, undefined, latest.year - 1);
      return true;
    }
    const newest = await netIncomes(db, left() - SCORING_MS, latest.year - 1);
    if (!("fresh" in newest)) {
      out.netIncome = newest;
      return true;
    }
    const q = await quarters(db, now);
    if (!("fresh" in q)) {
      out.quarters = q;
      return true;
    }
    out.quarters ??= q;
    const past = await missingPastYear(db, latest.year);
    if (past !== null) {
      out.pastYear = await refresh(db, now, undefined, past);
      return true;
    }
    const older = await netIncomes(db, left() - SCORING_MS);
    if ("fresh" in older) return false;
    out.netIncome = older;
    return true;
  };
  try {
    let longest = 0;
    for (;;) {
      const t = Date.now();
      if (!(await step())) break;
      longest = Math.max(longest, Date.now() - t);
      // Room for another step like the slowest so far, and for the scores after it.
      if (left() < longest + SCORING_MS) break;
    }
  } catch (e) {
    out.metricsError = e instanceof Error ? e.message : String(e);
  }
  try {
    out.conditions = await snapshot(db);
  } catch (e) {
    out.conditionsError = e instanceof Error ? e.message : String(e);
  }
  out.sic = left() > 5_000 ? await backfillSic(db, left()) : { skipped: "no_time_left" };
  return out;
}
