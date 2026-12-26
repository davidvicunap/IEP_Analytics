export type Lang = "es" | "en";

const locale = (lang: Lang) => (lang === "es" ? "es-US" : "en-US");

// Building an Intl formatter costs far more than using one, and a table or a chart readout
// formats hundreds of figures: each kind is built once per locale and reused.
const numberFormats = new Map<string, Intl.NumberFormat>();
const dateFormats = new Map<string, Intl.DateTimeFormat>();
function numberFormat(loc: string, opts: Intl.NumberFormatOptions): Intl.NumberFormat {
  const key = `${loc} ${JSON.stringify(opts)}`;
  let f = numberFormats.get(key);
  if (!f) numberFormats.set(key, (f = new Intl.NumberFormat(loc, opts)));
  return f;
}
function dateFormat(loc: string, opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${loc} ${JSON.stringify(opts)}`;
  let f = dateFormats.get(key);
  if (!f) dateFormats.set(key, (f = new Intl.DateTimeFormat(loc, opts)));
  return f;
}

export function fmtPrice(v: number | undefined, lang: Lang): string {
  if (v === undefined) return "—";
  return numberFormat(locale(lang), { style: "currency", currency: "USD", maximumFractionDigits: 2 }).format(v);
}

export function fmtPct(v: number | undefined, lang: Lang, opts: { sign?: boolean; fraction?: boolean } = {}): string {
  if (v === undefined) return "—";
  const n = opts.fraction ? v * 100 : v;
  // A value that rounds to zero is shown as 0.00%, never "+0.00%" or "-0.00%".
  const shown = Math.round(n * 100) === 0 ? 0 : n;
  const s = numberFormat(locale(lang), { maximumFractionDigits: 2, minimumFractionDigits: 2 }).format(shown);
  return `${opts.sign && shown > 0 ? "+" : ""}${s}%`;
}

/**
 * Direction of a price change as it is shown (two decimals). It is flat, neither a gain nor a
 * loss, only when the percentage and the dollar change (if given) both round to zero; a $20 move
 * on a $700,000 share is 0.00% but still a move.
 */
export function changeDirection(pct: number, value?: number): "up" | "down" | "flat" {
  const p = Math.round(pct * 100);
  if (p !== 0) return p > 0 ? "up" : "down";
  const cents = value === undefined ? 0 : Math.round(value * 100);
  return cents > 0 ? "up" : cents < 0 ? "down" : "flat";
}

export function fmtNum(v: number | undefined, lang: Lang, digits = 2): string {
  if (v === undefined) return "—";
  return numberFormat(locale(lang), { maximumFractionDigits: digits }).format(v);
}

/**
 * A share as a signed percentage: "+7.7%", "−9.4%". A change that rounds to zero at the digits
 * shown has no sign ("0%"), so a flat figure never reads as a gain or a loss.
 */
export function fmtSignedPct(v: number, lang: Lang, digits = 1): string {
  const shown = Math.abs(v) * 100;
  const zero = Math.round(shown * 10 ** digits) === 0;
  return `${zero ? "" : v > 0 ? "+" : "−"}${fmtNum(zero ? 0 : shown, lang, digits)}%`;
}

/**
 * A figure at a fixed number of decimals ("18.0", "−0.02"), for columns and figures read side by
 * side, where "18%" beside "18.6%" looks less precise than it is. A true minus sign, and a value
 * that rounds to zero is "0.0", never "−0.0"; with `sign`, gains get a "+".
 */
export function fmtFixed(v: number, lang: Lang, digits = 1, sign = false): string {
  const zero = Math.round(Math.abs(v) * 10 ** digits) === 0;
  const s = numberFormat(locale(lang), { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(zero ? 0 : Math.abs(v));
  return zero ? s : v < 0 ? `−${s}` : sign ? `+${s}` : s;
}

/** 1.2T / 345B / 12M style. Always K/M/B/T: Spanish "B" (billón) would mean 10^12. */
export function fmtBig(v: number | undefined, _lang?: Lang): string {
  if (v === undefined) return "—";
  return numberFormat("en-US", { notation: "compact", maximumFractionDigits: 2 }).format(v);
}

/** "6 nov, 16:00 ET": market time (New York), whatever the viewer's time zone. */
export function fmtAsOf(iso: string | undefined, lang: Lang): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const s = dateFormat(locale(lang), {
    timeZone: "America/New_York",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(d);
  return `${s} ET`;
}

export function fmtDate(iso: string, lang: Lang): string {
  const d = new Date(iso.includes("T") || iso.includes(" ") ? iso.replace(" ", "T") : iso + "T00:00:00");
  if (Number.isNaN(d.getTime())) return iso;
  return dateFormat(locale(lang), { dateStyle: "medium" }).format(d);
}

/** "October 2026". */
export function fmtMonth(iso: string, lang: Lang): string {
  const d = new Date(iso.slice(0, 7) + "-15T00:00:00");
  if (Number.isNaN(d.getTime())) return iso;
  return dateFormat(locale(lang), { month: "long", year: "numeric" }).format(d);
}

/** "Oct 28": the day and month, with the year only when it isn't this one. For lists where dates are recent. */
export function fmtDay(iso: string, lang: Lang, thisYear = new Date().getFullYear()): string {
  const d = new Date(iso.slice(0, 10) + "T00:00:00");
  if (Number.isNaN(d.getTime())) return iso;
  return dateFormat(locale(lang), { month: "short", day: "numeric", ...(d.getFullYear() === thisYear ? {} : { year: "numeric" }) }).format(d);
}

/** Where a price sits between a low and a high, 0–100, clamped (a stale range can be passed). The middle when the range is empty. */
export function rangePosition(low: number, high: number, price: number): number {
  if (!(high > low)) return 50;
  return Math.min(100, Math.max(0, ((price - low) / (high - low)) * 100));
}

/** An SEC name filed in capitals ("SERVICES-PREPACKAGED SOFTWARE") as "Services-Prepackaged Software"; "" for none. */
export const titleCase = (s: string | null | undefined): string => (s ? s.toLowerCase().replace(/(^|[\s&/-])([a-z])/g, (_, p, c) => p + c.toUpperCase()) : "");
