// Keyboard shortcuts: what a key press means, as a small state machine (the `g` prefix waits for
// its second key), and where each command's shortcut is shown. Pure: the page decides what to do
// with the answer (Shortcuts.tsx), so the rules are tested here without a browser.
import type { Command } from "./commands";

/** How long `g` waits for its second key. */
export const SEQUENCE_MS = 1500;

/** `g` then one of these goes to a page. */
export const GO = { h: "home", s: "screener", c: "canvas" } as const;
export type GoPage = (typeof GO)[keyof typeof GO];
export const GO_HREF: Record<GoPage, string> = { home: "/", screener: "/screener", canvas: "/canvas" };

/**
 * 1–5 ask the page for a tab with this window event (detail: the tab's index); the stock page
 * answers by cancelling it, so the key is left alone everywhere else (the canvas zooms with 1).
 */
export const TAB_EVENT = "iep-tab";

/** The stock page's tabs, in the order 1–5 picks them. */
export const TAB_KEYS = ["overview", "business", "valuation", "filings", "research"] as const;

export type ShortcutAction = { type: "help" } | { type: "go"; page: GoPage } | { type: "tab"; index: number } | { type: "move"; by: 1 | -1 };
/** "wait": the first key of a sequence; null: not a shortcut (the key goes on as usual). */
export type PressResult = ShortcutAction | "wait" | null;

export interface KeyPress {
  key: string;
  ctrl?: boolean;
  meta?: boolean;
  alt?: boolean;
  /** The key went to a text field, or an IME is composing. */
  typing?: boolean;
}

/** True when the event comes from a place where typing a letter means text. */
export function isTypingTarget(e: KeyboardEvent): boolean {
  if (e.isComposing || e.keyCode === 229) return true; // IME composition
  const el = e.target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable || !!el.closest?.("[contenteditable]:not([contenteditable=false])");
}

export function createShortcuts() {
  let pending: number | null = null; // when `g` was pressed
  return {
    /** What `k` means at `now` (ms). Typing, Ctrl, ⌘ and Alt always mean text or another command. */
    press(k: KeyPress, now: number): PressResult {
      const after = pending;
      pending = null;
      if (k.typing || k.ctrl || k.meta || k.alt) return null;
      const key = k.key;
      if (after !== null && now - after <= SEQUENCE_MS) {
        const page = GO[key.toLowerCase() as keyof typeof GO];
        if (page) return { type: "go", page };
        // Any other key ends the sequence and counts on its own (g, g starts again).
      }
      if (key === "g" || key === "G") {
        pending = now;
        return "wait";
      }
      if (key === "?") return { type: "help" };
      if (/^[1-5]$/.test(key)) return { type: "tab", index: Number(key) - 1 };
      if (key === "j") return { type: "move", by: 1 };
      if (key === "k") return { type: "move", by: -1 };
      return null;
    },
    /** A sequence is half typed. */
    get waiting() {
      return pending !== null;
    },
    reset() {
      pending = null;
    },
  };
}

/** The item j/k lands on: the first when none has the focus; the ends hold (no wrapping). */
export function nextIndex(current: number, count: number, by: 1 | -1): number | null {
  if (count <= 0) return null;
  if (current < 0 || current >= count) return 0;
  return Math.min(count - 1, Math.max(0, current + by));
}

/** The keys that do what a palette command does, when there are some (the stock's own tabs only on its page). */
export function shortcutFor(c: Command, onScreen?: string): string[] | null {
  if (c.type === "page") {
    const entry = (Object.entries(GO) as [string, GoPage][]).find(([, page]) => page === c.page || (c.page === "research" && page === "home"));
    return entry ? ["g", entry[0]] : null;
  }
  if (c.type === "shortcuts") return ["?"];
  if (c.type === "stock" && onScreen && c.symbol === onScreen) {
    const i = (TAB_KEYS as readonly string[]).indexOf(c.section);
    return i >= 0 ? [String(i + 1)] : null;
  }
  return null;
}
