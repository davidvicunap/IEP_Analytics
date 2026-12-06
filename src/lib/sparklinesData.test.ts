import { describe, expect, it } from "vitest";
import { memoryDaily, type HistoryDeps, type PriceSource } from "./dailyPricesData";
import { getSparklines } from "./sparklinesData";
import type { Candle } from "./types";

const day = (time: string, close: number): Candle => ({ time, open: close, high: close, low: close, close, volume: 1 });

function deps(calls: string[]): HistoryDeps {
  const source: PriceSource = {
    name: "demo",
    history: async (symbol) => {
      calls.push(symbol);
      return { ok: true, data: [day("2026-09-05", 10), day("2026-12-03", 12)], fetchedAt: "2026-12-04T00:00:00Z" };
    },
  };
  return { store: memoryDaily(), source, splits: async () => [], now: () => new Date("2026-12-05T15:00:00Z") };
}

describe("the hub's 3-month lines", () => {
  it("serve stored series without asking the provider; fill at most `fills` new ones; say which wait for the refresh", async () => {
    const calls: string[] = [];
    const d = deps(calls);
    await d.store.write("KO", { source: "demo", rows: [day("2026-08-01", 50), day("2026-12-03", 60)], fetchedAt: "2026-12-04T00:00:00Z", covers: "2026-12-03", replace: true, rescale: null });
    const out = await getSparklines(["KO", "MSFT", "JPM"], d, { fills: 1, source: "DEMO" });
    expect(out.items.KO).toEqual({ ok: true, data: { points: [{ time: "2026-12-03", close: 60 }], source: "DEMO" }, fetchedAt: "2026-12-04T00:00:00Z" });
    expect(out.items.MSFT).toMatchObject({ ok: true, data: { points: [{ time: "2026-09-05", close: 10 }, { time: "2026-12-03", close: 12 }] } });
    expect(out.items.JPM).toEqual({ ok: false, error: "not_stored" });
    expect(calls).toEqual(["MSFT"]);
  });
});
