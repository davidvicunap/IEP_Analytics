// Records the demo's outlook sentences into demo/sec-sample/outlook/: for each sample company,
// the second-latest 10-K in the recorded submissions (the one whose outlook the latest 10-K's
// results answer), read the way the app reads it (its MD&A's outlook sentences). Public domain.
//   npx tsx scripts/record-outlook-sample.ts
// Talks to sec.gov only (no FMP): one request a company.
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { htmlToBlocks } from "../src/lib/filingReader";
import { filingDocUrl } from "../src/lib/filingsShared";
import { outlookSentences } from "../src/lib/filingWatch";
import { mdnaOf } from "../src/lib/filingWatchData";
import { sampleName, type OutlookRead } from "../src/lib/promisesData";
import { secUserAgent } from "../src/lib/sec";
import { SAMPLE_DIR } from "../src/lib/secSampleShared";

const log = (event: string, extra: Record<string, unknown> = {}) => console.log(JSON.stringify({ event: `recordOutlook_${event}`, ...extra }));

// Straight to sec.gov (the app's client answers from the sample in demo mode).
async function get(url: string): Promise<string> {
  const res = await fetch(url, { headers: { "User-Agent": secUserAgent() }, signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.text();
}

async function main() {
  const dir = path.join(SAMPLE_DIR, "submissions");
  await mkdir(path.join(SAMPLE_DIR, "outlook"), { recursive: true });
  for (const file of await readdir(dir)) {
    const sub = JSON.parse(await readFile(path.join(dir, file), "utf8")) as { cik: string; filings: { recent: Record<string, string[]> } };
    const r = sub.filings.recent;
    const tenKs = r.form.flatMap((f, i) => (f === "10-K" ? [i] : []));
    if (tenKs.length < 2) continue;
    const i = tenKs[1];
    const cik = Number(sub.cik);
    const f = { accn: r.accessionNumber[i], primaryDocument: r.primaryDocument[i], form: "10-K" };
    const mdna = mdnaOf(htmlToBlocks(await get(filingDocUrl(cik, f))), f.form);
    const read: OutlookRead = { sentences: mdna ? outlookSentences(mdna) : [], noMdna: !mdna };
    await writeFile(path.join(SAMPLE_DIR, sampleName(f.accn)), JSON.stringify(read, null, 1) + "\n");
    log("company", { cik, accn: f.accn, sentences: read.sentences.length, noMdna: read.noMdna });
    await new Promise((res) => setTimeout(res, 300));
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
