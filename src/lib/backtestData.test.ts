import { beforeEach, describe, expect, it, vi } from "vitest";
import type { HistoryDeps } from "./dailyPricesData";

vi.mock("./dailyPricesData", () => ({ storedAsIs: vi.fn() }));

import { getBacktestPrices } from "./backtestData";
import { storedAsIs } from "./dailyPricesData";

const deps = {} as HistoryDeps;
const bars = (n: number, base: number) => Array.from({ length: n }, (_, i) => ({ time: `2026-01-${String(i + 1).padStart(2, "0")}`, open: base + i, high: 0, low: 0, close: base + i + 0.5, volume: 0 }));

beforeEach(() => {
  vi.mocked(storedAsIs).mockResolvedValue(
    new Map([
      ["SPY", { ok: true as const, data: bars(5, 600), fetchedAt: "2026-12-04T23:40:00.000Z" }],
      ["KO", { ok: true as const, data: bars(5, 60), fetchedAt: "2026-12-03T23:40:00.000Z" }],
      ["JPM", { ok: true as const, data: bars(4, 300), fetchedAt: "2026-12-04T23:40:00.000Z" }],
      ["ORCL", { ok: false as const, error: "not_stored" as const }],
    ]),
  );
});

describe("a backtest's prices", () => {
  it("reads SPY first, then the companies, and lines them up on one calendar", async () => {
    const p = await getBacktestPrices({ universe: "screen", symbols: ["KO", "JPM", "ORCL", "KO"], matched: 12 }, deps, 4, "FMP");
    expect(vi.mocked(storedAsIs)).toHaveBeenCalledWith(["SPY", "KO", "JPM", "ORCL"], deps, 4);
    expect(p.companies.map((c) => c.symbol)).toEqual(["KO", "JPM"]);
    // The test ends on JPM's last day; SPY's closes ride along.
    expect(p.dates).toEqual(["2026-01-01", "2026-01-02", "2026-01-03", "2026-01-04"]);
    expect(p.companies[0].open).toEqual([60, 61, 62, 63]);
    expect(p.spy).toEqual([600.5, 601.5, 602.5, 603.5]);
    expect(p.leftOut).toEqual([{ symbol: "ORCL", reason: "not_stored" }]);
    expect(p).toMatchObject({ universe: "screen", source: "FMP", pricesAt: "2026-12-03T23:40:00.000Z", matched: 12 });
  });

  it("runs without SPY, and says so by leaving it empty", async () => {
    vi.mocked(storedAsIs).mockResolvedValueOnce(
      new Map([
        ["SPY", { ok: false as const, error: "upstream" as const }],
        ["KO", { ok: true as const, data: bars(3, 60), fetchedAt: "2026-12-03T23:40:00.000Z" }],
      ]),
    );
    const p = await getBacktestPrices({ universe: "yours", symbols: ["KO"] }, deps, 4, "DEMO");
    expect(p.spy).toBeNull();
    expect(p.companies).toHaveLength(1);
    expect(p).not.toHaveProperty("matched");
  });
});
