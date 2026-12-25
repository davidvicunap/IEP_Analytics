"use client";

// What the frame (Desk) lends to the company page inside it.
import { createContext, useContext } from "react";

export type SwitchedBy = "keys" | "list" | "swipe";

export interface DeskFrame {
  /** Your companies, then the ones viewed recently: the order ← and → follow. */
  order: string[];
  /** Your companies only. */
  yours: string[];
  /** Opens a company in the view on screen. */
  open: (symbol: string, by: SwitchedBy) => void;
  /** Another company is on its way: what's on screen still belongs to the last one. */
  switching: boolean;
  /** The filing panel is showing beside the page (wide screens). */
  panel: boolean;
  setPanel: (open: boolean) => void;
  /** The last view opened in a tab on this visit, so it reopens where it was. */
  lastView: (tab: "numbers" | "filings") => string | undefined;
  rememberView: (tab: "numbers" | "filings", view: string) => void;
}

const NONE: DeskFrame = { order: [], yours: [], open: () => {}, switching: false, panel: true, setPanel: () => {}, lastView: () => undefined, rememberView: () => {} };

export const DeskContext = createContext<DeskFrame>(NONE);
export const useDesk = () => useContext(DeskContext);
