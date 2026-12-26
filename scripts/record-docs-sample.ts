// Records the demo's reports into demo/sec-sample/docs/: for each sample company, the newest
// 10-K, 10-Q, results press release and proxy statement in its recorded filings list, and the
// 10-K and 10-Q before (what the text checks compare the newest ones with), built the way the
// app builds them. Public domain.
//   npx tsx scripts/record-docs-sample.ts
// Talks to sec.gov only (no FMP): about 9 requests a company, one or two a second.
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { DOC_KINDS, latestOf } from "../src/lib/filingDoc";
import { readReport, sampleDocName } from "../src/lib/filingDocData";
import { parseFilings } from "../src/lib/filings";
import { secUserAgent } from "../src/lib/sec";
import { SAMPLE_DIR } from "../src/lib/secSampleShared";

const log = (event: string, extra: Record<string, unknown> = {}) => console.log(JSON.stringify({ event: `recordDocs_${event}`, ...extra }));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Straight to sec.gov (the app's client answers from the sample in demo mode).
let last = 0;
async function get(url: string): Promise<string> {
  await wait(Math.max(0, last + 400 - Date.now()));
  last = Date.now();
  const res = await fetch(url, { headers: { "User-Agent": secUserAgent() }, signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.text();
}

async function main() {
  const dir = path.join(SAMPLE_DIR, "submissions");
  await rm(path.join(SAMPLE_DIR, "docs"), { recursive: true, force: true });
  await mkdir(path.join(SAMPLE_DIR, "docs"), { recursive: true });
  for (const file of await readdir(dir)) {
    const sub = JSON.parse(await readFile(path.join(dir, file), "utf8")) as { cik: string; filings: { recent: Parameters<typeof parseFilings>[0] } };
    const cik = Number(sub.cik);
    const filings = parseFilings(sub.filings.recent);
    const newest = DOC_KINDS.filter((k) => k !== "8-K").map((k) => latestOf(filings, k));
    const before = ["10-K", "10-Q"].map((form) => filings.filter((f) => f.form === form)[1]);
    for (const f of [...newest, ...before]) {
      if (!f) continue;
      const doc = await readReport(cik, f, get);
      const gz = gzipSync(JSON.stringify(doc), { level: 9 });
      await writeFile(path.join(SAMPLE_DIR, sampleDocName(f.accn)), gz);
      log("report", { cik, form: f.form, accn: f.accn, filed: f.filed, blocks: doc.blocks.length, sections: doc.outline.length, figures: doc.facts.length, kb: Math.round(gz.length / 1024) });
    }
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
