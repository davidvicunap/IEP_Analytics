// The home page's remembered layout (read by the server render, written by the browser).
import { sanitizeList, WATCHLIST_LIMIT } from "./watchlistShared";

/** The alerts box's last height on this browser, in CSS px, so the next load reserves it. */
export const ALERTS_HEIGHT_COOKIE = "iep.alerts-h";
export const MAX_RESERVED_PX = 800;

/** Set while this browser gets alerts, so the home page reserves the short "on" line, not the setup panel. */
export const PUSH_ON_COOKIE = "iep.push-on";

/** Writes (or clears) a one-year cookie the home page's server render reads. */
export function rememberOnPage(name: string, value: string | null) {
  document.cookie = value === null ? `${name}=; path=/; max-age=0; samesite=lax` : `${name}=${value}; path=/; max-age=31536000; samesite=lax`;
}

type CookieJar = { get(name: string): { value: string } | undefined };

/** This browser had alerts on at its last visit (the home page shows the short line, not the setup panel). */
export function pushWasOn(jar: CookieJar): boolean {
  return jar.get(PUSH_ON_COOKIE)?.value === "1";
}

/** The alerts box height to keep while its check runs: a whole number of px up to the cap, else 0. */
export function reservedAlertsHeight(jar: CookieJar): number {
  const n = Number(jar.get(ALERTS_HEIGHT_COOKIE)?.value);
  return Number.isInteger(n) && n > 0 && n <= MAX_RESERVED_PX ? n : 0;
}

/**
 * The stocks followed in this browser (the list lives in localStorage; this copy lets the
 * server render every row of "Your companies" on the first paint). Comma-separated.
 */
export const FOLLOWED_COOKIE = "iep.followed";

/** The followed list this browser last saved, or null when it never did (the server lists the rows it knows; the browser adds the rest). */
export function followedFromCookie(jar: CookieJar): string[] | null {
  const raw = jar.get(FOLLOWED_COOKIE)?.value;
  if (raw === undefined) return null;
  return sanitizeList(raw.split(",").filter(Boolean)).slice(0, WATCHLIST_LIMIT);
}
