import { beforeEach, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "@/db/schema";
import type { Db } from "@/db/client";
import { htmlToBlocks } from "./filingReader";
import type { WatchCard } from "./filingWatch";
import { coveredFrom, mdnaOf, runWatch, trackersBySymbol, type WatchPayload } from "./filingWatchData";
import en from "./i18n/en";
import { watchMessages, type PushMessage } from "./push";
import type { Result } from "./types";

let db: Db;

beforeEach(async () => {
  const pg = drizzle(new PGlite(), { schema });
  await migrate(pg, { migrationsFolder: "./drizzle" });
  db = pg as unknown as Db;
  await db.insert(schema.securities).values([
    { symbol: "KO", cik: 21344, name: "Coca-Cola", sic: 2080, sicDescription: "BEVERAGES", rank: 1 },
    { symbol: "MSFT", cik: 789019, name: "Microsoft", sic: 7372, sicDescription: "SOFTWARE", rank: 2 },
  ]);
  const at = new Date("2026-11-01T00:00:00Z");
  await db.insert(schema.userPrefs).values([
    { owner: "ana", key: "watchlist", value: ["KO", "MSFT"], updatedAt: at },
    { owner: "ben", key: "watchlist", value: ["KO"], updatedAt: at },
  ]);
});

const card = (id: string, date: string, o: Partial<WatchCard> = {}): WatchCard => ({
  id,
  kind: "quarterly",
  date,
  form: "10-Q",
  accn: id,
  reportDate: null,
  url: `https://www.sec.gov/${id}`,
  flags: [],
  figures: [],
  text: { status: "checked", result: null },
  ...o,
});

const payload = (symbol: string, cards: WatchCard[]): Result<WatchPayload> => ({
  ok: true,
  fetchedAt: "2026-12-08T00:00:00Z",
  data: { symbol, cik: 1, name: symbol, since: "2024-12-08", coveredFrom: null, cards, sources: {} as WatchPayload["sources"], checkedAt: null },
});

it("knows who follows each company", async () => {
  expect(await trackersBySymbol(db)).toEqual(new Map([["KO", ["ana", "ben"]], ["MSFT", ["ana"]]]));
});

describe("the watch job", () => {
  it("records a company's first check silently, then tells each follower once about recent cards and new flags", async () => {
    let cards: Record<string, WatchCard[]> = { KO: [card("q2", "2026-08-01")], MSFT: [card("m1", "2026-10-28")] };
    const sent: { owner: string; messages: PushMessage[] }[] = [];
    const deps = (now: string) => ({
      now: new Date(now),
      build: async (s: string) => payload(s, cards[s]),
      notify: async (owner: string, b: (t: typeof en, lang: "en") => PushMessage[]) => {
        sent.push({ owner, messages: b(en, "en") });
        return { push: { sent: 1 } };
      },
    });

    const first = await runWatch(db, deps("2026-12-01T14:00:00Z"));
    expect(first).toMatchObject({ companies: 2, checked: 2, recorded: 2, announced: 0, owners: 0 });
    expect(sent).toEqual([]);

    // A new report with a red flag, a flag found later on one already seen, and an old card read late.
    cards = {
      KO: [
        card("q3", "2026-12-03", { flags: [{ kind: "materialWeakness", quote: "Management identified a material weakness." }] }),
        card("q2", "2026-08-01", { flags: [{ kind: "lateFiling", form: "NT 10-Q" }] }),
      ],
      MSFT: [card("m1", "2026-10-28"), card("m0", "2025-02-01", { kind: "annual", form: "10-K", flags: [{ kind: "goingConcern", quote: "…" }] })],
    };
    const second = await runWatch(db, deps("2026-12-04T14:00:00Z"));
    // q3 (card + flag) and q2's new flag are recorded; q2 is too old to announce. m0 (card + flag) is recorded silently.
    expect(second).toMatchObject({ checked: 2, recorded: 5, announced: 1, owners: 2, sent: 2 });
    expect(sent.map((s) => s.owner)).toEqual(["ana", "ben"]);
    expect(sent[0].messages).toEqual([
      { title: "KO: a red flag in its filings", body: "10-Q · Dec 3, 2026: material weakness in its controls", url: "/stock/KO?tab=filings&view=watch", tag: "watch-KO" },
    ]);

    // Nothing new: nothing recorded or sent.
    const third = await runWatch(db, deps("2026-12-05T14:00:00Z"));
    expect(third).toMatchObject({ recorded: 0, announced: 0, owners: 0 });
    expect(sent).toHaveLength(2);
  });

  it("counts a company it couldn't read and goes on with the rest", async () => {
    const r = await runWatch(db, {
      build: async (s) => (s === "KO" ? { ok: false, error: "upstream" } : payload(s, [card("m1", "2026-10-28")])),
      notify: async () => ({ push: { sent: 0 } }),
    });
    expect(r).toMatchObject({ checked: 1, failed: 1 });
  });
});

describe("the push", () => {
  it("names a new report without flags, says when its text isn't read yet, and sums up above three companies", () => {
    const item = (o: Partial<WatchCardNews> = {}): WatchCardNews => ({ form: "10-Q", kind: "quarterly", date: "2026-11-04", flags: [], isNew: true, textChecked: true, ...o });
    type WatchCardNews = Parameters<typeof watchMessages>[0][number]["items"][number];
    expect(watchMessages([{ symbol: "KO", items: [item()] }], en, "en")).toEqual([
      { title: "KO filed its 10-Q", body: "10-Q · Nov 4, 2026: no red flags found", url: "/stock/KO?tab=filings&view=watch", tag: "watch-KO" },
    ]);
    expect(watchMessages([{ symbol: "KO", items: [item({ textChecked: false })] }], en, "en")[0].body).toBe("10-Q · Nov 4, 2026: no red flags in its form or figures; its text is read next");
    const insiders = watchMessages([{ symbol: "NVDA", items: [item({ form: "4", kind: "insiders", flags: ["insiderSelling"] })] }], en, "en")[0];
    expect(insiders.body).toBe("Insiders (Form 4) · Nov 4, 2026: insiders selling together");
    const many = watchMessages(["KO", "MSFT", "NVDA", "JPM"].map((symbol, i) => ({ symbol, items: [item({ flags: i === 0 ? ["dilution"] : [] })] })), en, "en");
    expect(many).toEqual([{ title: "4 of your companies have new filings", body: "KO · MSFT · NVDA · JPM\n1 with red flags. Open each to see them.", url: "/", tag: "watch" }]);
  });
});

it("says where the timeline starts when the SEC's recent list was cut short, not for a younger company", () => {
  const f = (filed: string) => ({ accn: filed, form: "8-K", filed, reportDate: null, primaryDocument: "", description: "", items: [], inlineXbrl: false });
  const busy = Array.from({ length: 1000 }, () => f("2026-02-01"));
  expect(coveredFrom(busy, false, "2024-12-08")).toBe("2026-02-01");
  expect(coveredFrom([f("2026-02-01")], true, "2024-12-08")).toBe("2026-02-01");
  expect(coveredFrom([f("2026-02-01")], false, "2024-12-08")).toBeNull(); // listed a year ago
  expect(coveredFrom([f("2024-01-01")], true, "2024-12-08")).toBeNull();
});

it("finds a 10-Q's MD&A under Part I, Item 2, not Part II's short Item 2", () => {
  const filler = "Sales grew on volume and price in every segment we report. ".repeat(20);
  const html = `<p>Item 1. Financial Statements</p><p>${filler}</p><p>Item 2. Management's Discussion and Analysis</p><p>We expect margins to improve next year as costs ease.</p><p>${filler}</p><p>Item 3. Quantitative and Qualitative Disclosures</p><p>${filler}</p><p>Item 2. Unregistered Sales of Equity Securities</p><p>None.</p>`;
  const mdna = mdnaOf(htmlToBlocks(html), "10-Q");
  expect(mdna?.[0]).toBe("We expect margins to improve next year as costs ease.");
});
