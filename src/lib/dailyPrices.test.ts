import { describe, expect, it } from "vitest";
import { adjustForSplits, applyMerge, fillStart, isCurrent, mergeRefresh, refreshBudget, refreshStart, settledDay, settledOnly, type StoredDay } from "./dailyPrices";
import type { Candle } from "./types";

const bar = (time: string, close: number, volume = 1000): Candle => ({ time, open: close, high: close * 1.01, low: close * 0.99, close, volume });
const kept = (c: Candle, fetchedAt = "2026-11-20T23:40:00Z"): StoredDay => ({ ...c, fetchedAt });

describe("which day's bar is final", () => {
  // 2026-11-24 is a Tuesday; New York is on EST (UTC−5).
  it("a day's bar settles at 18:00 New York; before that the last final bar is the market day before", () => {
    expect(settledDay(new Date("2026-11-24T22:59:00Z"))).toBe("2026-11-23"); // 17:59 New York
    expect(settledDay(new Date("2026-11-24T23:00:00Z"))).toBe("2026-11-24"); // 18:00
    expect(settledDay(new Date("2026-11-25T04:30:00Z"))).toBe("2026-11-24"); // 23:30 New York, 04:30 UTC next day
  });

  it("skips weekends both ways", () => {
    expect(settledDay(new Date("2026-11-23T15:00:00Z"))).toBe("2026-11-20"); // Monday 10:00 → Friday
    expect(settledDay(new Date("2026-11-21T23:30:00Z"))).toBe("2026-11-20"); // Saturday evening → Friday
    expect(settledDay(new Date("2026-11-22T12:00:00Z"))).toBe("2026-11-20"); // Sunday → Friday
  });

  it("gives a coin every day, settled an hour after midnight UTC", () => {
    expect(settledDay(new Date("2026-11-22T12:00:00Z"), "BTCUSD")).toBe("2026-11-21"); // Sunday → Saturday
    expect(settledDay(new Date("2026-11-23T00:59:00Z"), "ETHUSD")).toBe("2026-11-21"); // Sunday's bar not final yet
    expect(settledDay(new Date("2026-11-23T01:00:00Z"), "ETHUSD")).toBe("2026-11-22");
    expect(settledDay(new Date("2026-11-22T12:00:00Z"), "MSFT")).toBe("2026-11-20");
    const covers = { source: "fmp" as const, covers: "2026-11-20", refreshedAt: "2026-11-20T23:40:00Z" };
    // A coin's series stored through Friday is renewed on Sunday; a stock's isn't.
    expect(isCurrent(covers, "fmp", new Date("2026-11-22T12:00:00Z"), "BTCUSD")).toBe(false);
    expect(isCurrent(covers, "fmp", new Date("2026-11-22T12:00:00Z"), "KO")).toBe(true);
  });

  it("follows daylight saving time (EDT, UTC−4)", () => {
    expect(settledDay(new Date("2026-07-15T21:59:00Z"))).toBe("2026-07-14"); // 17:59 EDT
    expect(settledDay(new Date("2026-07-15T22:00:00Z"))).toBe("2026-07-15"); // 18:00 EDT
  });

  it("keeps final bars only, one per day, in date order, and drops bars that aren't prices", () => {
    const got = settledOnly([bar("2026-11-24", 12), bar("2026-11-20", 10), bar("2026-11-23", 11), bar("2026-11-23", 11.5), { ...bar("2026-11-19", 9), close: Number.NaN }], "2026-11-23");
    expect(got.map((c) => [c.time, c.close])).toEqual([
      ["2026-11-20", 10],
      ["2026-11-23", 11.5],
    ]);
  });
});

describe("at most one refresh per symbol per market day", () => {
  const state = { source: "fmp" as const, covers: "2026-11-23", refreshedAt: "2026-11-23T23:40:00Z" };
  it("a series covering the last settled day answers without the provider until the next day's bar settles", () => {
    expect(isCurrent(state, "fmp", new Date("2026-11-24T15:00:00Z"))).toBe(true); // Tuesday 10:00: Monday's is the latest final bar
    expect(isCurrent(state, "fmp", new Date("2026-11-24T23:05:00Z"))).toBe(false); // Tuesday 18:05: Tuesday's has settled
    expect(isCurrent(null, "fmp", new Date("2026-11-24T15:00:00Z"))).toBe(false);
  });
  it("a series from the other source never counts as current (demo and real days never mix)", () => {
    expect(isCurrent({ ...state, source: "demo" }, "fmp", new Date("2026-11-24T15:00:00Z"))).toBe(false);
  });
  it("a first fill goes 5 years back; a refresh 10 days before the last stored day", () => {
    expect(fillStart(new Date("2026-11-24T15:00:00Z"))).toBe("2021-11-24");
    expect(refreshStart("2026-11-23")).toBe("2026-11-13");
  });
});

describe("merging a refresh", () => {
  const stored = [bar("2026-11-18", 100), bar("2026-11-19", 101), bar("2026-11-20", 102)];

  it("appends the new days when the compared ones agree", () => {
    const fresh = [bar("2026-11-19", 101), bar("2026-11-20", 102.004), bar("2026-11-23", 103)];
    const m = mergeRefresh(stored, fresh);
    expect(m).toEqual({ kind: "merge", rows: fresh, rescale: null });
  });

  it("keeps gaps: a day the provider didn't give stays missing, nothing is interpolated", () => {
    const fresh = [bar("2026-11-20", 102), bar("2026-11-24", 104)]; // no 2026-11-23
    const m = mergeRefresh(stored, fresh);
    expect(m.kind).toBe("merge");
    if (m.kind !== "merge") return;
    const days = applyMerge(stored.map((c) => kept(c)), m, "2026-11-24T23:40:00Z");
    expect(days.map((d) => d.time)).toEqual(["2026-11-18", "2026-11-19", "2026-11-20", "2026-11-24"]);
  });

  it("notices a 4-for-1 split the provider has adjusted for since: the stored days are rescaled, then the new ones added", () => {
    // The provider now gives every compared day at a quarter of what we stored.
    const fresh = [bar("2026-11-19", 25.25), bar("2026-11-20", 25.5), bar("2026-11-23", 26)];
    const m = mergeRefresh(stored, fresh);
    expect(m).toEqual({ kind: "merge", rows: fresh, rescale: { through: "2026-11-20", factor: 4 } });
    if (m.kind !== "merge") return;
    const days = applyMerge([kept(bar("2026-10-01", 80, 500)), ...stored.map((c) => kept(c))], m, "2026-11-23T23:40:00Z");
    expect(days[0]).toMatchObject({ time: "2026-10-01", close: 20, volume: 2000 }); // older than the window: rescaled too
    expect(days.map((d) => d.close)).toEqual([20, 25, 25.25, 25.5, 26]);
  });

  it("a split adjusted part-way through the window: rescales only the days before the agreeing ones", () => {
    // We stored the 20th already at the new prices (the provider adjusted the older days later).
    const mine = [bar("2026-11-18", 100), bar("2026-11-19", 101), bar("2026-11-20", 51)];
    const fresh = [bar("2026-11-18", 50), bar("2026-11-19", 50.5), bar("2026-11-20", 51), bar("2026-11-23", 52)];
    expect(mergeRefresh(mine, fresh)).toEqual({ kind: "merge", rows: fresh, rescale: { through: "2026-11-19", factor: 2 } });
  });

  it("a 1-for-10 reverse split rescales the other way", () => {
    const fresh = [bar("2026-11-19", 1010), bar("2026-11-20", 1020)];
    expect(mergeRefresh(stored, fresh)).toMatchObject({ rescale: { through: "2026-11-20", factor: 0.1 } });
  });

  it("past prices changed by anything but a split (or nothing to compare): filled again", () => {
    expect(mergeRefresh(stored, [bar("2026-11-19", 97), bar("2026-11-20", 102)])).toEqual({ kind: "restated" });
    expect(mergeRefresh(stored, [bar("2026-11-19", 50.5), bar("2026-11-20", 34)])).toEqual({ kind: "restated" }); // ÷2 then ÷3
    expect(mergeRefresh(stored, [bar("2026-11-23", 103)])).toEqual({ kind: "restated" });
  });

  it("an empty answer adds nothing", () => {
    expect(mergeRefresh(stored, [])).toEqual({ kind: "merge", rows: [], rescale: null });
  });
});

describe("known splits on reading", () => {
  // NVDA-like 10-for-1 effective 2026-11-23 (the first day at the new prices).
  const split = { symbol: "NVDA", ratio: 10, date: "2026-11-23" };

  it("days stored before the split took effect are divided by its ratio; volume multiplied", () => {
    const days = [kept(bar("2026-11-19", 1200, 100), "2026-11-19T23:40:00Z"), kept(bar("2026-11-20", 1210, 100), "2026-11-20T23:40:00Z")];
    const got = adjustForSplits(days, [split]);
    expect(got.map((c) => c.close)).toEqual([120, 121]);
    expect(got[0].volume).toBe(1000);
    expect(got[0]).not.toHaveProperty("fetchedAt");
  });

  it("a jump by the ratio on the split day means the days before aren't adjusted yet", () => {
    const days = [kept(bar("2026-11-20", 1210)), kept(bar("2026-11-23", 118), "2026-11-23T23:40:00Z")];
    expect(adjustForSplits(days, [split]).map((c) => c.close)).toEqual([121, 118]);
  });

  it("days the provider had already adjusted are left alone (no jump on the split day)", () => {
    const days = [kept(bar("2026-11-20", 121), "2026-11-23T23:40:00Z"), kept(bar("2026-11-23", 118), "2026-11-23T23:40:00Z")];
    expect(adjustForSplits(days, [split]).map((c) => c.close)).toEqual([121, 118]);
    // Fetched on the split day or later, with no day from the split on stored yet: taken as adjusted.
    expect(adjustForSplits([kept(bar("2026-11-20", 121), "2026-11-23T14:40:00Z")], [split]).map((c) => c.close)).toEqual([121]);
  });

  it("two splits compose; a split before the first stored day changes nothing", () => {
    // Stored before either split: a 2-for-1 on 2026-07-01 (the jump is in the stored days), then the 10-for-1.
    const days = [kept(bar("2026-06-30", 400), "2026-06-30T23:40:00Z"), kept(bar("2026-07-01", 202), "2026-07-01T23:40:00Z"), kept(bar("2026-11-20", 1210), "2026-11-20T23:40:00Z")];
    const got = adjustForSplits(days, [{ symbol: "NVDA", ratio: 2, date: "2026-07-01" }, split, { symbol: "NVDA", ratio: 4, date: "2020-01-02" }]);
    expect(got.map((c) => c.close)).toEqual([20, 20.2, 121]);
  });
});

describe("the after-close refresh's budget", () => {
  it("spends only what's left of the day's quota, keeping 10 calls, up to the cap", () => {
    expect(refreshBudget(100, 250, 60)).toBe(60);
    expect(refreshBudget(200, 250, 60)).toBe(40);
    expect(refreshBudget(245, 250, 60)).toBe(0);
    expect(refreshBudget(null, 250, 60)).toBe(60); // no count: the cap alone
  });
});
