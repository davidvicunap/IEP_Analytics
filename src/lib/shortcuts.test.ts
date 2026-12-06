import { describe, expect, it } from "vitest";
import { createShortcuts, nextIndex, SEQUENCE_MS, shortcutFor } from "./shortcuts";

describe("reading key presses", () => {
  it("g then h, s or c goes to a page; the second key must come in time", () => {
    const s = createShortcuts();
    expect(s.press({ key: "g" }, 0)).toBe("wait");
    expect(s.waiting).toBe(true);
    expect(s.press({ key: "s" }, 400)).toEqual({ type: "go", page: "screener" });
    expect(s.waiting).toBe(false);
    s.press({ key: "g" }, 1000);
    expect(s.press({ key: "H" }, 1000 + SEQUENCE_MS)).toEqual({ type: "go", page: "home" });
    s.press({ key: "g" }, 5000);
    expect(s.press({ key: "c" }, 5001 + SEQUENCE_MS)).toBeNull(); // too late: c alone means nothing
  });

  it("any other key ends a sequence and counts on its own", () => {
    const s = createShortcuts();
    s.press({ key: "g" }, 0);
    expect(s.press({ key: "j" }, 10)).toEqual({ type: "move", by: 1 });
    expect(s.press({ key: "h" }, 20)).toBeNull();
    s.press({ key: "g" }, 30);
    expect(s.press({ key: "g" }, 40)).toBe("wait"); // g, g starts again
    expect(s.press({ key: "c" }, 50)).toEqual({ type: "go", page: "canvas" });
  });

  it("? opens the list, 1–5 pick a tab, j and k move", () => {
    const s = createShortcuts();
    expect(s.press({ key: "?" }, 0)).toEqual({ type: "help" });
    expect(s.press({ key: "1" }, 0)).toEqual({ type: "tab", index: 0 });
    expect(s.press({ key: "5" }, 0)).toEqual({ type: "tab", index: 4 });
    expect(s.press({ key: "6" }, 0)).toBeNull();
    expect(s.press({ key: "k" }, 0)).toEqual({ type: "move", by: -1 });
    expect(s.press({ key: "J" }, 0)).toBeNull(); // Shift+J is not j
  });

  it("does nothing while typing or with Ctrl, ⌘ or Alt, and forgets a half-typed sequence", () => {
    const s = createShortcuts();
    expect(s.press({ key: "?", typing: true }, 0)).toBeNull();
    expect(s.press({ key: "1", ctrl: true }, 0)).toBeNull();
    expect(s.press({ key: "k", meta: true }, 0)).toBeNull();
    expect(s.press({ key: "j", alt: true }, 0)).toBeNull();
    s.press({ key: "g" }, 0);
    expect(s.press({ key: "h", typing: true }, 10)).toBeNull();
    expect(s.press({ key: "h" }, 20)).toBeNull();
    s.press({ key: "g" }, 30);
    s.reset();
    expect(s.press({ key: "s" }, 40)).toBeNull();
  });
});

describe("moving through a list", () => {
  it("starts at the first item, stops at the ends, and needs items", () => {
    expect(nextIndex(-1, 4, 1)).toBe(0);
    expect(nextIndex(-1, 4, -1)).toBe(0);
    expect(nextIndex(0, 4, 1)).toBe(1);
    expect(nextIndex(3, 4, 1)).toBe(3);
    expect(nextIndex(0, 4, -1)).toBe(0);
    expect(nextIndex(9, 4, -1)).toBe(0); // the focused item is gone: start again
    expect(nextIndex(0, 0, 1)).toBeNull();
  });
});

describe("shortcuts shown in the palette", () => {
  it("names the keys for pages, the list itself and the tabs of the stock on screen", () => {
    expect(shortcutFor({ type: "page", page: "home" })).toEqual(["g", "h"]);
    expect(shortcutFor({ type: "page", page: "research" })).toEqual(["g", "h"]);
    expect(shortcutFor({ type: "page", page: "screener" })).toEqual(["g", "s"]);
    expect(shortcutFor({ type: "page", page: "canvas" })).toEqual(["g", "c"]);
    expect(shortcutFor({ type: "page", page: "methodology" })).toBeNull();
    expect(shortcutFor({ type: "shortcuts" })).toEqual(["?"]);
    expect(shortcutFor({ type: "stock", symbol: "MSFT", section: "valuation" }, "MSFT")).toEqual(["3"]);
    expect(shortcutFor({ type: "stock", symbol: "MSFT", section: "research" }, "MSFT")).toEqual(["5"]);
    expect(shortcutFor({ type: "stock", symbol: "MSFT", section: "insiders" }, "MSFT")).toBeNull();
    expect(shortcutFor({ type: "stock", symbol: "KO", section: "valuation" }, "MSFT")).toBeNull();
    expect(shortcutFor({ type: "setting", setting: "dark" })).toBeNull();
  });
});
