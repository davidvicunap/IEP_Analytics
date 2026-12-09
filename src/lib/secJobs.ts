// Background jobs for sector data, shared by the build script and the daily cron.
import type { Db } from "@/db/client";
import { backfillSic, latestMetricsYear, metricsComplete, missingPastYear, refreshCompanyMetrics, refreshCompanyQuarters } from "./peers";
import { snapshotConditions } from "./conditionData";

const METRICS_STALE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * One step per run, so each fits in the cron's minute: refreshes yearly peer inputs when older than
 * a week (or missing the newest figures); else stores the year before the reference year (the
 * screener's Piotroski F); else the quarters the condition score's direction reads (two per run);
 * else one more past year for the score's history and track record. Then records the condition
 * scores that changed, and fills SIC codes with the time left.
 */
export async function runSectorJobs(
  db: Db,
  budgetMs: number,
  refresh: typeof refreshCompanyMetrics = refreshCompanyMetrics,
  quarters: typeof refreshCompanyQuarters = refreshCompanyQuarters,
  snapshot: typeof snapshotConditions = snapshotConditions,
) {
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
      const q = await quarters(db);
      out.quarters = q;
      if ("fresh" in q) {
        const past = await missingPastYear(db, latest.year);
        if (past !== null) out.pastYear = await refresh(db, new Date(), undefined, past);
      }
    }
  } catch (e) {
    out.metricsError = e instanceof Error ? e.message : String(e);
  }
  try {
    out.conditions = await snapshot(db);
  } catch (e) {
    out.conditionsError = e instanceof Error ? e.message : String(e);
  }
  const left = budgetMs - (Date.now() - started);
  out.sic = left > 5_000 ? await backfillSic(db, left) : { skipped: "no_time_left" };
  return out;
}
