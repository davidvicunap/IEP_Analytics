// Today's error and provider-failure counts (UTC day): Redis, or memory in demo mode, nothing
// otherwise. Each report is also one structured log line, which Vercel's runtime logs keep and
// search. Recording never throws into the request that hit the error.
import { isDemo } from "./demoMode";
import { sortErrors, sortFailures, type ErrorCount, type ErrorReport, type FailureCount } from "./errorReports";
import { getRedis } from "./redis";

type Redis = NonNullable<ReturnType<typeof getRedis>>;

/** Distinct rows kept per day: past this, new kinds of error are logged but not counted. */
export const MAX_ROWS = 200;
const KEEP_SECONDS = 3 * 24 * 60 * 60;
const day = (d: Date) => d.toISOString().slice(0, 10);
export const failuresKey = (d = new Date()) => `iep:failures:${day(d)}`;
export const errorsKey = (d = new Date()) => `iep:errors:${day(d)}`;

export interface ErrorStore {
  failure(provider: FailureCount["provider"], endpoint: string, kind: string): Promise<void>;
  error(report: ErrorReport): Promise<void>;
  today(): Promise<{ failures: FailureCount[]; errors: ErrorCount[] }>;
}

const failureField = (provider: string, endpoint: string, kind: string) => [provider, endpoint, kind].join("|");
const errorField = (r: ErrorReport) => JSON.stringify([r.side, r.kind, r.route, r.name, r.message, r.frame]);

function parseFailures(hash: Record<string, number | string>): FailureCount[] {
  return Object.entries(hash).flatMap(([field, n]) => {
    const [provider, endpoint, kind] = field.split("|");
    const count = Number(n);
    return (provider === "fmp" || provider === "sec") && endpoint && kind && count > 0 ? [{ provider, endpoint, kind, count }] : [];
  });
}

function parseErrors(hash: Record<string, number | string>): ErrorCount[] {
  return Object.entries(hash).flatMap(([field, n]) => {
    try {
      const [side, kind, route, name, message, frame] = JSON.parse(field) as [ErrorReport["side"], ErrorReport["kind"], string, string, string, string | null];
      const count = Number(n);
      return count > 0 ? [{ side, kind, route, name, message, frame, count }] : [];
    } catch {
      return [];
    }
  });
}

export function redisErrors(redis: Redis, now: () => Date = () => new Date()): ErrorStore {
  const bump = async (key: string, field: string) => {
    if (!(await redis.hexists(key, field)) && (await redis.hlen(key)) >= MAX_ROWS) return;
    if ((await redis.hincrby(key, field, 1)) === 1) await redis.expire(key, KEEP_SECONDS);
  };
  return {
    failure: (provider, endpoint, kind) => bump(failuresKey(now()), failureField(provider, endpoint, kind)),
    error: (r) => bump(errorsKey(now()), errorField(r)),
    async today() {
      const [f, e] = await Promise.all([redis.hgetall<Record<string, number>>(failuresKey(now())), redis.hgetall<Record<string, number>>(errorsKey(now()))]);
      return { failures: sortFailures(parseFailures(f ?? {})), errors: sortErrors(parseErrors(e ?? {})) };
    },
  };
}

export function memoryErrors(now: () => Date = () => new Date()): ErrorStore {
  const maps = new Map<string, Map<string, number>>();
  const bump = (key: string, field: string) => {
    const m = maps.get(key) ?? new Map<string, number>();
    maps.set(key, m);
    if (!m.has(field) && m.size >= MAX_ROWS) return;
    m.set(field, (m.get(field) ?? 0) + 1);
  };
  const read = (key: string) => Object.fromEntries(maps.get(key) ?? []);
  return {
    async failure(provider, endpoint, kind) {
      bump(failuresKey(now()), failureField(provider, endpoint, kind));
    },
    async error(r) {
      bump(errorsKey(now()), errorField(r));
    },
    async today() {
      return { failures: sortFailures(parseFailures(read(failuresKey(now())))), errors: sortErrors(parseErrors(read(errorsKey(now())))) };
    },
  };
}

// One demo store per process (the /stats page and the API routes are separate bundles).
const shared = globalThis as typeof globalThis & { __iepDemoErrors?: ErrorStore };
export function errorStore(): ErrorStore | null {
  const redis = getRedis();
  if (redis) return redisErrors(redis);
  if (isDemo()) return (shared.__iepDemoErrors ??= memoryErrors());
  return null;
}

/** A provider answered with a failure: logged by the caller, counted here by endpoint and kind. */
export async function recordProviderFailure(provider: FailureCount["provider"], endpoint: string, kind: string): Promise<void> {
  try {
    await errorStore()?.failure(provider, endpoint, kind);
  } catch (e) {
    console.warn(JSON.stringify({ event: "failure_record_error", provider, message: e instanceof Error ? e.message : String(e) }));
  }
}

/** An error from the server or the browser: one log line (scrubbed), and today's count. */
export async function recordError(report: ErrorReport): Promise<void> {
  console.error(JSON.stringify({ event: `${report.side}_error`, ...report }));
  try {
    await errorStore()?.error(report);
  } catch (e) {
    console.warn(JSON.stringify({ event: "error_record_error", message: e instanceof Error ? e.message : String(e) }));
  }
}
