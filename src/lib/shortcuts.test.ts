import { describe, expect, it } from "vitest";
import { readKey, shortcutFor } from "./shortcuts";

describe("reading key presses", () => {
  it("? lists the shortcuts, 1–4 pick a view, ← and → move between companies", () => {
    expect(readKey({ key: "?" })).toEqual({ type: "help" });
    expect(readKey({ key: "1" })).toEqual({ type: "tab", index: 0 });
    expect(readKey({ key: "4" })).toEqual({ type: "tab", index: 3 });
    expect(readKey({ key: "5" })).toBeNull();
    expect(readKey({ key: "ArrowRight" })).toEqual({ type: "step", by: 1 });
    expect(readKey({ key: "ArrowLeft" })).toEqual({ type: "step", by: -1 });
  });

  it("any letter starts a search with it, whatever its case", () => {
    expect(readKey({ key: "m" })).toEqual({ type: "find", letter: "m" });
    expect(readKey({ key: "K" })).toEqual({ type: "find", letter: "k" });
    for (const key of ["Enter", "Tab", " ", "ñ", "ArrowDown", "F5", "/", "."]) expect(readKey({ key }), key).toBeNull();
  });

  it("does nothing while typing or with Ctrl, ⌘ or Alt", () => {
    expect(readKey({ key: "?", typing: true })).toBeNull();
    expect(readKey({ key: "ArrowRight", typing: true })).toBeNull();
    expect(readKey({ key: "1", ctrl: true })).toBeNull();
    expect(readKey({ key: "c", meta: true })).toBeNull();
    expect(readKey({ key: "ArrowLeft", alt: true })).toBeNull(); // the browser's Back
  });

  it("leaves the arrows to a table that scrolls sideways", () => {
    expect(readKey({ key: "ArrowRight", scrolls: true })).toBeNull();
    expect(readKey({ key: "2", scrolls: true })).toEqual({ type: "tab", index: 1 });
  });
});

describe("shortcuts shown in the palette", () => {
  it("names the keys for the list itself and the views of the company on screen", () => {
    expect(shortcutFor({ type: "shortcuts" })).toEqual(["?"]);
    expect(shortcutFor({ type: "stock", symbol: "MSFT", section: "chart" }, "MSFT")).toEqual(["1"]);
    expect(shortcutFor({ type: "stock", symbol: "MSFT", section: "research" }, "MSFT")).toEqual(["4"]);
    expect(shortcutFor({ type: "stock", symbol: "MSFT", section: "insiders" }, "MSFT")).toBeNull();
    expect(shortcutFor({ type: "stock", symbol: "KO", section: "chart" }, "MSFT")).toBeNull();
    expect(shortcutFor({ type: "page", page: "home" })).toBeNull();
    expect(shortcutFor({ type: "setting", setting: "dark" })).toBeNull();
  });
});
