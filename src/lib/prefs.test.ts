import { describe, expect, it } from "vitest";
import { MAX_SCREENS, PREF_KEYS, isEmptyPref, isPrefKey, mergePref, normalizePref, parseScreens, planSync } from "./prefs";

describe("account settings", () => {
  it("knows its keys", () => {
    expect(PREF_KEYS).toEqual(["watchlist", "screens", "risk", "canvases", "chartstudies", "pricechart"]);
    expect(isPrefKey("watchlist")).toBe(true);
    expect(isPrefKey("theme")).toBe(false);
  });

  it("stores only what the app can read back", () => {
    expect(normalizePref("watchlist", ["orcl", "ORCL", 7, "<b>", "msft"])).toEqual(["ORCL", "MSFT"]);
    expect(normalizePref("watchlist", { not: "a list" })).toBeNull();
    expect(normalizePref("screens", [{ name: " Mine ", query: "roic=15" }, { name: "Mine", query: "x" }, { name: 3 }])).toEqual([{ name: "Mine", query: "roic=15" }]);
  });

  it("caps saved screens", () => {
    const many = Array.from({ length: MAX_SCREENS + 5 }, (_, i) => ({ name: `S${i}`, query: "" }));
    expect(parseScreens(many)).toHaveLength(MAX_SCREENS);
  });

  it("our chart's style and indicators: the account's choice, unless it hasn't made one", () => {
    expect(normalizePref("pricechart", { style: "line", studies: ["sma50", "x"] })).toEqual({ style: "line", studies: ["sma50"] });
    expect(normalizePref("pricechart", ["sma50"])).toBeNull();
    expect(isEmptyPref("pricechart", { style: "candles", studies: [] })).toBe(true);
    expect(mergePref("pricechart", { style: "candles", studies: [] }, { style: "line", studies: ["rsi"] })).toEqual({ style: "line", studies: ["rsi"] });
    expect(mergePref("pricechart", { style: "candles", studies: ["sma200"] }, { style: "line", studies: ["rsi"] })).toEqual({ style: "candles", studies: ["sma200"] });
  });

  it("merges a device's first sync without losing either side", () => {
    expect(mergePref("watchlist", ["ORCL", "MSFT"], ["KO", "ORCL"])).toEqual(["ORCL", "MSFT", "KO"]);
    expect(mergePref("screens", [{ name: "A", query: "1" }], [{ name: "A", query: "2" }, { name: "B", query: "3" }])).toEqual([
      { name: "A", query: "1" },
      { name: "B", query: "3" },
    ]);
  });

  it("treats a new device's defaults as empty, except the column choice", () => {
    expect(isEmptyPref("watchlist", [])).toBe(true);
    expect(isEmptyPref("screens", [{ name: "A", query: "" }])).toBe(false);
  });
});

describe("sync plan per device", () => {
  const acct = (value: unknown, updatedAt = "2026-11-19T10:00:00.000Z") => ({ value, updatedAt });

  it("first sync: uploads a device's list when the account has none, skips empty defaults", () => {
    expect(planSync("watchlist", undefined, ["ORCL"], null, false)).toEqual({ upload: true });
    expect(planSync("watchlist", undefined, [], null, false)).toEqual({ upload: false, mark: "" });
  });

  it("first sync: merges with the account and uploads only if the device added something", () => {
    expect(planSync("watchlist", acct(["ORCL"]), ["KO"], null, false)).toEqual({ apply: ["ORCL", "KO"], upload: true });
    expect(planSync("watchlist", acct(["ORCL", "KO"]), ["KO"], null, false)).toEqual({ apply: ["ORCL", "KO"], upload: false, mark: "2026-11-19T10:00:00.000Z" });
  });

  it("later: takes a newer account version, keeps pending local edits, and does nothing otherwise", () => {
    const a = acct(["MSFT"], "2026-11-19T11:00:00.000Z");
    expect(planSync("watchlist", a, ["ORCL"], "2026-11-19T10:00:00.000Z", false)).toEqual({ apply: ["MSFT"], upload: false, mark: "2026-11-19T11:00:00.000Z" });
    expect(planSync("watchlist", a, ["ORCL"], "2026-11-19T10:00:00.000Z", true)).toEqual({ upload: true });
    expect(planSync("watchlist", a, ["MSFT"], "2026-11-19T11:00:00.000Z", false)).toEqual({ upload: false });
  });
});

describe("risk settings (guided plan)", () => {
  it("are an object, empty until an account size is set, and the account's choice wins once it has one", () => {
    expect(normalizePref("risk", { account: 5000, pct: 0.02 })).toEqual({ account: 5000, pct: 0.02, currency: "USD", fractions: true });
    expect(normalizePref("risk", [1])).toBeNull();
    expect(isEmptyPref("risk", { account: null, pct: 0.01 })).toBe(true);
    expect(mergePref("risk", { account: 8000, pct: 0.01, currency: "MXN" }, { account: 3000, pct: 0.02 })).toMatchObject({ account: 8000, pct: 0.01, currency: "MXN" });
    expect(mergePref("risk", { account: null, pct: 0.01 }, { account: 3000, pct: 0.02 })).toMatchObject({ account: 3000, pct: 0.02 });
  });
});
