// Background jobs for sector data, shared by the build script and the daily cron.
import type { Db } from "@/db/client";
import { backfillSic, latestMetricsYear, metricsComplete, refreshCompanyMetrics } from "./peers";

const METRICS_STALE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Refreshes yearly peer inputs when older than a week (or missing the screener's figures); on a run
 * with nothing to refresh, stores the year before the reference year once, for the screener's
 * Piotroski F (one year per run keeps each within the cron's minute). Then fills SIC codes with
 * the time left.
 */
export async function runSectorJobs(db: Db, budgetMs: number, refresh: typeof refreshCompanyMetrics = refreshCompanyMetrics) {
  const started = Date.now();
  const out: Record<string, unknown> = {};
  const latest = await latestMetricsYear(db);
  try {
    if (!latest || Date.now() - latest.updatedAt.getTime() > METRICS_STALE_MS || !(await metricsComplete(db, latest.year))) {
      out.metrics = await refresh(db);
    } else if (!(await metricsComplete(db, latest.year - 1))) {
      out.metrics = { fresh: true, year: latest.year };
      out.priorYear = await refresh(db, new Date(), undefined, latest.year - 1);
    } else {
      out.metrics = { fresh: true, year: latest.year };
    }
  } catch (e) {
    out.metricsError = e instanceof Error ? e.message : String(e);
  }
  const left = budgetMs - (Date.now() - started);
  out.sic = left > 5_000 ? await backfillSic(db, left) : { skipped: "no_time_left" };
  return out;
}
