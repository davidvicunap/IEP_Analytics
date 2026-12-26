// A filing's files, from its index page at the SEC: which one is the report, and which exhibits
// are worth reading with it (an 8-K's press release, an annual report printed as an exhibit).
import { decodeEntities } from "./filingHtml";

export interface FilingFile {
  name: string;
  /** "8-K", "EX-99.1", "EX-13"… as the index page says. */
  type: string;
}

/** The documents an index page lists, in its order (the data files below them are left out). */
export function parseIndex(html: string): FilingFile[] {
  const table = /<table[^>]*summary="Document Format Files"[^>]*>([\s\S]*?)<\/table>/i.exec(html)?.[1] ?? "";
  const out: FilingFile[] = [];
  for (const row of table.split(/<tr\b/i).slice(1)) {
    const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => m[1]);
    const href = /href="([^"]+)"/i.exec(cells[2] ?? "")?.[1];
    const type = decodeEntities((cells[3] ?? "").replace(/<[^>]+>/g, "")).trim();
    const name = href?.split("/").pop() ?? "";
    if (type && /\.html?$/i.test(name)) out.push({ name, type });
  }
  return out;
}

/** Exhibits read with a current report: the press release and what came with it. */
export const MAX_EXHIBITS = 3;

/** The files that make up a current report as people read it: its press releases first, then the form. */
export function currentReportFiles(files: readonly FilingFile[], primary: FilingFile): FilingFile[] {
  const news = files.filter((f) => /^EX-99(\.\d+)?$/i.test(f.type)).slice(0, MAX_EXHIBITS);
  return [...news, primary];
}

/** An annual report printed as an exhibit (Item 7 then only points at it). */
export const annualReportFile = (files: readonly FilingFile[]): FilingFile | null => files.find((f) => /^EX-13(\.\d+)?$/i.test(f.type)) ?? null;
