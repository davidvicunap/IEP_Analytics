import { describe, expect, it } from "vitest";
import type { Filing } from "./filingsShared";
import { settleRows, type SnapState } from "./snapshotClient";
import { batchSettled, batchSymbols, chunk, MAX_SNAPSHOT_BATCH, pickFilings, settled, snapshotsUrl, type SnapshotPayload } from "./snapshotShared";

const f = (form: string, filed: string, items: string[] = []): Filing => ({ accn: `${form}-${filed}`, form, filed, reportDate: null, primaryDocument: "d.htm", description: "", items, inlineXbrl: false });

describe("hub row summary", () => {
  it("picks the newest periodic report, skipping amendments", () => {
    const filings = [f("4", "2026-11-09"), f("SC 13G/A", "2026-11-08"), f("8-K", "2026-11-05", ["2.02", "9.01"]), f("10-K/A", "2026-11-04"), f("10-Q", "2026-10-30"), f("10-K", "2026-02-01")];
    expect(pickFilings(filings).report).toMatchObject({ form: "10-Q", filed: "2026-10-30" });
    expect(pickFilings([f("4", "2026-01-01")])).toMatchObject({ report: null, recent: [] });
  });

  it("lists the last week's filings about the business and estimates the next results", () => {
    const filings = [
      f("8-K", "2026-11-18", ["7.01"]),
      f("4", "2026-11-17"),
      f("10-Q", "2026-11-12"),
      f("8-K", "2026-11-05", ["2.02"]), // more than a week ago
      f("8-K", "2026-02-04", ["2.02"]), // last year's results for the coming quarter
    ];
    const r = pickFilings(filings, "2026-11-19");
    expect(r.recent.map((x) => x.form)).toEqual(["8-K", "10-Q"]);
    expect(r.nextResults).toEqual({ date: "2027-02-03", basedOn: "2026-02-04" });
    expect(pickFilings([f("10-Q", "2026-11-12")], "2026-11-19").nextResults).toBeNull();
  });

  it("is cacheable once the filings answered", () => {
    const base: SnapshotPayload = { symbol: "X", cik: 1, filings: { ok: true, data: { report: null, recent: [], nextResults: null } } };
    expect(settled(base)).toBe(true);
    expect(settled({ ...base, filings: { ok: false, error: "upstream" } })).toBe(false);
  });
});

describe("several rows in one request", () => {
  const payload = (symbol: string, filingsOk = true): SnapshotPayload => ({
    symbol,
    cik: 1,
    filings: filingsOk ? { ok: true, data: { report: null, recent: [], nextResults: null } } : { ok: false, error: "upstream" },
  });
  const norm = (s: string) => (/^[a-z.\-]{1,10}$/i.test(s.trim()) ? s.trim().toUpperCase() : null);

  it("reads the symbols once each, and refuses an empty, invalid or oversized list", () => {
    expect(batchSymbols("msft, KO,MSFT", norm)).toEqual(["MSFT", "KO"]);
    expect(batchSymbols("", norm)).toBeNull();
    expect(batchSymbols(null, norm)).toBeNull();
    expect(batchSymbols("MSFT,<b>", norm)).toBeNull();
    expect(batchSymbols(Array.from({ length: MAX_SNAPSHOT_BATCH }, () => "KO").join(","), norm)).toEqual(["KO"]);
    expect(batchSymbols(Array.from({ length: MAX_SNAPSHOT_BATCH + 1 }, () => "KO").join(","), norm)).toBeNull();
  });

  it("the same list is the same address, whatever its order", () => {
    expect(snapshotsUrl(["NVDA", "KO", "BRK.B"])).toBe("/api/sec/snapshots?s=BRK.B,KO,NVDA");
    expect(snapshotsUrl(["KO", "NVDA"])).toBe(snapshotsUrl(["NVDA", "KO"]));
  });

  it("splits long lists", () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunk([], 2)).toEqual([]);
  });

  it("the CDN keeps a batch only when every row answered with its filings", () => {
    const at = "2026-12-04T15:00:00Z";
    expect(batchSettled({ items: { MSFT: { ok: true, data: payload("MSFT"), fetchedAt: at } } })).toBe(true);
    expect(batchSettled({ items: { MSFT: { ok: true, data: payload("MSFT"), fetchedAt: at }, KO: { ok: false, error: "not_found" } } })).toBe(false);
    expect(batchSettled({ items: { MSFT: { ok: true, data: payload("MSFT", false), fetchedAt: at } } })).toBe(false);
  });

  it("each row takes its own answer; a failed request fails the rows it carried, and answered rows stay", () => {
    const at = "2026-12-04T15:00:00Z";
    const prev: Record<string, SnapState> = { ORCL: { status: "ok", data: payload("ORCL"), fetchedAt: at }, MSFT: { status: "loading" }, KO: { status: "loading" }, NVDA: { status: "loading" } };
    const r = { ok: true as const, fetchedAt: at, data: { items: { MSFT: { ok: true as const, data: payload("MSFT"), fetchedAt: at }, KO: { ok: false as const, error: "not_found" as const } } } };
    const next = settleRows(prev, ["MSFT", "KO", "NVDA"], r);
    expect(next.ORCL).toBe(prev.ORCL);
    expect(next.MSFT).toEqual({ status: "ok", data: payload("MSFT"), fetchedAt: at });
    expect(next.KO).toEqual({ status: "error", issue: "not_found" });
    expect(next.NVDA).toEqual({ status: "error", issue: "upstream" }); // left out of the answer
    expect(settleRows(prev, ["ORCL", "MSFT"], { ok: false, error: "rate_limited" })).toEqual({ ...prev, MSFT: { status: "error", issue: "rate_limited" } });
  });
});
