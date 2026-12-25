// Keyboard shortcuts: what a key press means, and where each command's shortcut is shown. Pure:
// the page decides what to do with the answer (Shortcuts.tsx), so the rules are tested here
// without a browser.
import type { Command } from "./commands";

/** 1–4 ask the page for a view with this window event (detail: its index); a company page answers by cancelling it, so the key is left alone everywhere else. */
export const TAB_EVENT = "iep-tab";
/** ← and → ask for the company before or after (detail: -1 or 1); answered the same way. */
export const STEP_EVENT = "iep-step";
/** Opens the command palette (detail: what has been typed so far). */
export const PALETTE_EVENT = "iep-palette";

export type ShortcutAction = { type: "help" } | { type: "tab"; index: number } | { type: "step"; by: 1 | -1 } | { type: "find"; letter: string };

export interface KeyPress {
  key: string;
  ctrl?: boolean;
  meta?: boolean;
  alt?: boolean;
  /** The key went to a text field or a widget with its own keys, or an IME is composing. */
  typing?: boolean;
  /** The focus is on something that scrolls sideways with the arrows. */
  scrolls?: boolean;
}

/** True when the event comes from a place where typing a letter means text. */
export function isTypingTarget(e: KeyboardEvent): boolean {
  if (e.isComposing || e.keyCode === 229) return true; // IME composition
  const el = e.target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable || !!el.closest?.("[contenteditable]:not([contenteditable=false])");
}

/** What a key means; null: not a shortcut (the key goes on as usual). */
export function readKey(k: KeyPress): ShortcutAction | null {
  if (k.typing || k.ctrl || k.meta || k.alt) return null;
  if (k.key === "?") return { type: "help" };
  if (/^[1-4]$/.test(k.key)) return { type: "tab", index: Number(k.key) - 1 };
  if (k.key === "ArrowLeft" || k.key === "ArrowRight") return k.scrolls ? null : { type: "step", by: k.key === "ArrowRight" ? 1 : -1 };
  // Any letter starts a search: a ticker typed anywhere opens it.
  if (/^[a-z]$/i.test(k.key)) return { type: "find", letter: k.key.toLowerCase() };
  return null;
}

/** The keys that do what a palette command does, when there are some (a view's number only for the company on screen). */
export function shortcutFor(c: Command, onScreen?: string): string[] | null {
  if (c.type === "shortcuts") return ["?"];
  if (c.type === "stock" && onScreen && c.symbol === onScreen && !c.keep) {
    if (c.section === "chart") return ["1"];
    if (c.section === "research") return ["4"];
  }
  return null;
}
