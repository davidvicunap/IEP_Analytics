// How a filing is called, short enough for a button. Shared by the list, the panel and the reader.
import { kindOf } from "@/lib/filingDoc";
import type { Filing } from "@/lib/filingsShared";
import type { CoreDict } from "@/lib/i18n/es";

type Named = Pick<Filing, "form" | "items">;

export function docLabel(t: Pick<CoreDict, "filings">, f: Named): string {
  if (/^8-K/.test(f.form) && f.items.includes("5.07") && !f.items.includes("2.02")) return t.filings.vote;
  const kind = kindOf(f);
  if (!kind || f.form.endsWith("/A")) return f.form;
  return kind === "proxy" && !f.form.startsWith("DEF 14") ? f.form : kind === "10-K" || kind === "10-Q" || kind === "8-K" ? f.form : t.filings.kinds[kind];
}

/** An 8-K's subjects, without the ones that only say it has attachments. */
export function subjects(f: Pick<Filing, "items">, names: Record<string, string>): string {
  const said = f.items.filter((i) => i !== "9.01");
  const list = said.length > 1 ? said.filter((i) => i !== "7.01" && i !== "8.01") : said;
  return (list.length ? list : said).map((i) => names[i] ?? i).join(" · ");
}
