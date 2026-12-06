import { afterEach, describe, expect, it, vi } from "vitest";
import { earningsUrl } from "./apiUrls";
import type { EarningsPayload } from "./earningsData";
import { stockSeeds } from "./stockSeed";
import type { Result } from "./types";

const answer: Result<EarningsPayload> = {
  ok: true,
  data: { symbol: "ORCL", next: { kind: "estimated", date: "2026-12-09", basedOn: "2025-12-10" } as EarningsPayload["next"], fmpIssue: "not_configured" },
  fetchedAt: "2026-12-04T01:54:10.210Z",
};

afterEach(() => vi.restoreAllMocks());

describe("stockSeeds", () => {
  it("seeds the earnings date under the URL the browser would ask", async () => {
    const seeds = await stockSeeds("ORCL", { load: async () => answer });
    expect(Object.keys(seeds)).toEqual([earningsUrl("ORCL")]);
    expect(earningsUrl("ORCL")).toBe("/api/earnings/ORCL");
    expect(seeds[earningsUrl("ORCL")]).toEqual(answer);
  });

  it("encodes the symbol the way the hook does", () => {
    expect(earningsUrl("BRK.B")).toBe("/api/earnings/BRK.B");
    expect(earningsUrl("A/B")).toBe("/api/earnings/A%2FB");
  });

  it("leaves a late answer to the browser", async () => {
    vi.useFakeTimers();
    const slow = new Promise<Result<EarningsPayload>>(() => {});
    const seeding = stockSeeds("ORCL", { capMs: 50, load: () => slow });
    await vi.advanceTimersByTimeAsync(60);
    expect(await seeding).toEqual({});
    vi.useRealTimers();
  });

  it("seeds nothing when no source answers or the loader throws", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await stockSeeds("ORCL", { load: async () => ({ ok: false, error: "upstream" }) })).toEqual({});
    expect(await stockSeeds("ORCL", { load: async () => Promise.reject(new Error("boom")) })).toEqual({});
    expect(console.error).toHaveBeenCalledOnce();
  });
});
