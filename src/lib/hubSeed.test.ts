import { afterEach, describe, expect, it, vi } from "vitest";

const getQuotes = vi.fn();
vi.mock("./data", async (orig) => ({ ...(await orig<typeof import("./data")>()), getQuotes: (s: string[]) => getQuotes(s), dataSource: () => "DEMO" }));
const { hubQuotes } = await import("./hubSeed");

afterEach(() => {
  getQuotes.mockReset();
  vi.useRealTimers();
});

const quote = { symbol: "MSFT", name: "Microsoft", price: 420, change: 1, changePercent: 0.2, currency: "USD", exchange: "NASDAQ", source: "DEMO" as const };

describe("the hub's prices, read with the page", () => {
  it("passes on each symbol's answer with its source", async () => {
    getQuotes.mockResolvedValue([{ symbol: "MSFT", quote, fetchedAt: "2026-12-04T15:00:00Z" }, { symbol: "ZZZZ", error: "not_found" }]);
    expect(await hubQuotes(["MSFT", "ZZZZ"])).toEqual({ source: "DEMO", entries: [{ symbol: "MSFT", quote, fetchedAt: "2026-12-04T15:00:00Z" }, { symbol: "ZZZZ", error: "not_found" }] });
  });

  it("leaves them to the browser when they're late or fail, and asks for nothing when there's no list", async () => {
    vi.useFakeTimers();
    getQuotes.mockReturnValue(new Promise(() => {})); // never answers
    const late = hubQuotes(["MSFT"], 2000);
    await vi.advanceTimersByTimeAsync(2000);
    expect(await late).toBeNull();
    vi.useRealTimers();
    vi.spyOn(console, "error").mockImplementation(() => {});
    getQuotes.mockRejectedValue(new Error("down"));
    expect(await hubQuotes(["MSFT"])).toBeNull();
    getQuotes.mockClear();
    expect(await hubQuotes([])).toBeNull();
    expect(getQuotes).not.toHaveBeenCalled();
  });

  it("asks for one request's worth at most", async () => {
    getQuotes.mockResolvedValue([]);
    await hubQuotes(Array.from({ length: 45 }, (_, i) => `S${i}`));
    expect(getQuotes.mock.calls[0][0]).toHaveLength(30);
  });
});
