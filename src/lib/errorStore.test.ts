import { describe, expect, it, vi } from "vitest";
import { errorsKey, failuresKey, MAX_ROWS, memoryErrors, redisErrors, type ErrorStore } from "./errorStore";
import type { ErrorReport } from "./errorReports";

/** The few Redis hash commands the store uses, in memory. */
function fakeRedis() {
  const hashes = new Map<string, Map<string, number>>();
  const h = (k: string) => hashes.get(k) ?? hashes.set(k, new Map()).get(k)!;
  return {
    hashes,
    expire: vi.fn(async () => 1),
    hexists: async (k: string, f: string) => (h(k).has(f) ? 1 : 0),
    hlen: async (k: string) => h(k).size,
    hincrby: async (k: string, f: string, n: number) => {
      h(k).set(f, (h(k).get(f) ?? 0) + n);
      return h(k).get(f)!;
    },
    hgetall: async (k: string) => (hashes.has(k) ? Object.fromEntries(h(k)) : null),
  };
}

const report = (over: Partial<ErrorReport> = {}): ErrorReport => ({ side: "browser", kind: "error", route: "/", name: "TypeError", message: "x is not a function", frame: null, ...over });
const at = new Date("2026-12-05T10:00:00Z");

const stores: [string, () => ErrorStore][] = [
  ["memory", () => memoryErrors(() => at)],
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ["redis", () => redisErrors(fakeRedis() as any, () => at)],
];

describe.each(stores)("counting today's errors and failures (%s)", (_, make) => {
  it("counts each kind once per row, most frequent first, real failures before expected answers", async () => {
    const s = make();
    await s.error(report());
    await s.error(report());
    await s.error(report({ side: "server", kind: "request", route: "/stock/[symbol]", message: "boom" }));
    await s.failure("fmp", "quote", "plan_restricted");
    await s.failure("fmp", "quote", "plan_restricted");
    await s.failure("sec", "companyfacts", "upstream");
    const t = await s.today();
    expect(t.errors.map((e) => [e.side, e.count])).toEqual([
      ["browser", 2],
      ["server", 1],
    ]);
    expect(t.failures).toEqual([
      { provider: "sec", endpoint: "companyfacts", kind: "upstream", count: 1 },
      { provider: "fmp", endpoint: "quote", kind: "plan_restricted", count: 2 },
    ]);
  });

  it("stops adding new rows past the day's cap, but keeps counting the ones it has", async () => {
    const s = make();
    for (let i = 0; i < MAX_ROWS; i++) await s.error(report({ message: `m${i}` }));
    await s.error(report({ message: "one too many" }));
    await s.error(report({ message: "m0" }));
    const t = await s.today();
    expect(t.errors).toHaveLength(MAX_ROWS);
    expect(t.errors[0]).toMatchObject({ message: "m0", count: 2 });
  });
});

describe("keys", () => {
  it("are per UTC day and expire", async () => {
    expect(errorsKey(at)).toBe("iep:errors:2026-12-05");
    expect(failuresKey(at)).toBe("iep:failures:2026-12-05");
    const redis = fakeRedis();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const s = redisErrors(redis as any, () => at);
    await s.failure("fmp", "quote", "upstream");
    await s.failure("fmp", "quote", "upstream");
    expect(redis.expire).toHaveBeenCalledTimes(1);
    expect(redis.hashes.get("iep:failures:2026-12-05")?.get("fmp|quote|upstream")).toBe(2);
  });
});
