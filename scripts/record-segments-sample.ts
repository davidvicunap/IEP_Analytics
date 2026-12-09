// Records the demo's segments and regions into demo/sec-sample/xbrl/: for each sample company's
// latest 10-K in the recorded submissions, its XBRL instance and labels (public domain), trimmed
// to what lib/segments.ts reads.
//   npx tsx scripts/record-segments-sample.ts
// Talks to sec.gov only (no FMP): three requests a company. The recording is checked: the trimmed
// files must give exactly the report the full ones give.
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { secUserAgent } from "../src/lib/sec";
import { SAMPLE_DIR } from "../src/lib/secSampleShared";
import { CONCEPTS, parseContexts, segmentReport, type FilingRef } from "../src/lib/segments";
import { sampleName, xbrlFiles } from "../src/lib/segmentsData";

const log = (event: string, extra: Record<string, unknown> = {}) => console.log(JSON.stringify({ event: `recordSegments_${event}`, ...extra }));

// Straight to sec.gov (the app's client answers from the sample in demo mode), at most 5 requests a second.
let next = 0;
async function get(url: string): Promise<string> {
  const wait = next - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  next = Date.now() + 200;
  const res = await fetch(url, { headers: { "User-Agent": secUserAgent() }, signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.text();
}

const tags = (xml: string, name: string) => [...xml.matchAll(new RegExp(`<(?:[\\w-]+:)?${name}\\b[^>]*?(?:\\/>|>[\\s\\S]*?<\\/(?:[\\w-]+:)?${name}>)`, "g"))].map((m) => m[0]);
const attr = (s: string, name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(s)?.[1] ?? null;

/** The instance with only the facts the report reads and the contexts they point at. */
function trimInstance(xml: string): { text: string; members: Set<string> } {
  const root = /<((?:[\w-]+:)?xbrl)\b[^>]*>/.exec(xml);
  if (!root) throw new Error("no xbrl root");
  const facts = [...xml.matchAll(/<([\w-]+:[\w-]+)\b[^>]*?(?:\/>|>[^<]*<\/\1>)/g)].map((m) => m[0]).filter((f) => CONCEPTS.has(/^<([\w-]+:[\w-]+)/.exec(f)![1]));
  const used = new Set(facts.map((f) => attr(f, "contextRef")));
  const contexts = tags(xml, "context").filter((c) => used.has(attr(c, "id")));
  const members = new Set<string>();
  for (const c of parseContexts(contexts.join("\n")).values()) for (const m of Object.values(c.dims)) members.add(m);
  return { text: `<?xml version="1.0" encoding="utf-8"?>\n${root[0]}\n${contexts.join("\n")}\n${facts.join("\n")}\n</${root[1]}>\n`, members };
}

/** The labels of the members those contexts use, as the filing gives them. */
function trimLabels(xml: string, members: Set<string>): string {
  const locs = tags(xml, "loc").filter((l) => members.has((attr(l, "xlink:href")?.split("#")[1] ?? "").replace("_", ":")));
  const locIds = new Set(locs.map((l) => attr(l, "xlink:label")));
  const arcs = tags(xml, "labelArc").filter((a) => locIds.has(attr(a, "xlink:from")));
  const to = new Set(arcs.map((a) => attr(a, "xlink:to")));
  const labels = tags(xml, "label").filter((l) => to.has(attr(l, "xlink:label")));
  return `<?xml version="1.0" encoding="utf-8"?>\n<link:linkbase xmlns:link="http://www.xbrl.org/2003/linkbase" xmlns:xlink="http://www.w3.org/1999/xlink">\n<link:labelLink>\n${[...locs, ...labels, ...arcs].join("\n")}\n</link:labelLink>\n</link:linkbase>\n`;
}

async function main() {
  const dir = path.join(SAMPLE_DIR, "submissions");
  await mkdir(path.join(SAMPLE_DIR, "xbrl"), { recursive: true });
  for (const file of await readdir(dir)) {
    const sub = JSON.parse(await readFile(path.join(dir, file), "utf8")) as { cik: string; filings: { recent: Record<string, string[]> } };
    const r = sub.filings.recent;
    const i = r.form.indexOf("10-K");
    if (i < 0) continue;
    const cik = Number(sub.cik);
    const accn = r.accessionNumber[i];
    const ref: FilingRef = { accn, form: "10-K", filed: r.filingDate[i], reportDate: r.reportDate[i] || r.filingDate[i] };
    const folder = `https://www.sec.gov/Archives/edgar/data/${cik}/${accn.replace(/-/g, "")}`;
    const index = JSON.parse(await get(`${folder}/index.json`)) as { directory: { item: { name: string }[] } };
    const files = xbrlFiles(index.directory.item.map((x) => x.name));
    if (!files) throw new Error(`${accn}: no XBRL instance`);
    const [instance, labels] = [await get(`${folder}/${files.instance}`), await get(`${folder}/${files.labels}`)];
    const full = segmentReport(instance, labels, ref);
    const trimmed = trimInstance(instance);
    const lab = trimLabels(labels, trimmed.members);
    if (!isDeepStrictEqual(segmentReport(trimmed.text, lab, ref), full)) throw new Error(`${accn}: the trimmed XBRL reads differently`);
    await writeFile(path.join(SAMPLE_DIR, sampleName(accn, "instance")), trimmed.text);
    await writeFile(path.join(SAMPLE_DIR, sampleName(accn, "labels")), lab);
    log("company", { cik, accn, breakdowns: full.breakdowns.map((b) => `${b.kind}:${b.rows.length}`), bytes: trimmed.text.length + lab.length, from: instance.length + labels.length });
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
