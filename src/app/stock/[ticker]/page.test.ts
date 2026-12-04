import { beforeEach, describe, expect, it, vi } from "vitest";

const page = vi.hoisted(() => ({ result: null as unknown }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("@/lib/data", () => ({
  normalizeSymbol: (s: string) => (/^[A-Z]{1,5}$/i.test(s) ? s.toUpperCase() : null),
  getStockPage: vi.fn(async () => page.result),
  getStockSections: vi.fn(() => ({ source: "FMP" })),
}));
vi.mock("@/lib/stockSeed", () => ({ stockSeeds: vi.fn(async (s: string) => ({ [`/api/earnings/${s}`]: { ok: true, data: { symbol: s }, fetchedAt: "t" } })) }));
vi.mock("@/components/StockView", () => ({ default: () => null }));
vi.mock("@/components/DataUnavailable", () => ({ default: () => null }));

import StockPage from "./page";
import StockView from "@/components/StockView";
import DataUnavailable from "@/components/DataUnavailable";
import { SeedProvider } from "@/lib/seed";
import { stockSeeds } from "@/lib/stockSeed";

const run = (ticker: string) => StockPage({ params: Promise.resolve({ ticker }) });

type El = { type: unknown; props: Record<string, unknown> & { children?: El } };
/** The page inside its seed provider (the header's earnings date, read with the page). */
const view = (el: El) => {
  expect(el.type).toBe(SeedProvider);
  return el.props.children!;
};

beforeEach(() => {
  page.result = null;
  vi.mocked(stockSeeds).mockClear();
});

describe("stock page status", () => {
  it("answers 404 for an invalid or unknown ticker, before anything streams", async () => {
    await expect(run("123")).rejects.toThrow("NEXT_NOT_FOUND");
    page.result = { kind: "not_found" };
    await expect(run("ZZZZ")).rejects.toThrow("NEXT_NOT_FOUND");
    // A mistyped ticker costs no earnings read (a provider call on a cold cache).
    expect(stockSeeds).not.toHaveBeenCalled();
  });

  it("tells a provider outage apart from an unknown ticker", async () => {
    page.result = { kind: "unavailable", issue: "rate_limited" };
    const el = (await run("ORCL")) as { type: unknown; props: { issue: string } };
    expect(el.type).toBe(DataUnavailable);
    expect(el.props.issue).toBe("rate_limited");
    expect(stockSeeds).not.toHaveBeenCalled();
  });

  it("renders the page with the quote and the streaming sections", async () => {
    const quote = { symbol: "ORCL", name: "Oracle", price: 1, change: 0, changePercent: 0 };
    page.result = { kind: "ok", identity: { symbol: "ORCL", name: "Oracle" }, quote, fetchedAt: "t", priceIssue: null };
    const outer = (await run("orcl")) as El;
    expect(Object.keys(outer.props.seeds as object)).toEqual(["/api/earnings/ORCL"]);
    const el = view(outer) as unknown as { type: unknown; props: { quote: { symbol: string }; identity: { symbol: string } } };
    expect(el.type).toBe(StockView);
    expect(el.props.identity.symbol).toBe("ORCL");
    expect(el.props.quote.symbol).toBe("ORCL");
  });

  it("opens a company with no price at all, saying why", async () => {
    page.result = { kind: "ok", identity: { symbol: "HIMS", name: "Hims & Hers Health, Inc." }, quote: null, fetchedAt: null, priceIssue: "plan_restricted" };
    const el = view((await run("HIMS")) as El) as unknown as { type: unknown; props: { quote: unknown; priceIssue: string } };
    expect(el.type).toBe(StockView);
    expect(el.props.quote).toBeNull();
    expect(el.props.priceIssue).toBe("plan_restricted");
  });
});
