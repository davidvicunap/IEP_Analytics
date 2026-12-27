// Records the demo's segments into demo/sec-sample/segments/: for each sample company, what ten
// years of its 10-Ks and 10-Qs break down (lib/segments.ts), read from the filings' own XBRL
// (public domain) by the app's own reader, as it keeps them in the database.
//   npx tsx scripts/record-segments-sample.ts
// Talks to sec.gov only (no FMP): about 45 reports a company, two or three requests each, under
// a minute a company.
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { parseFilings } from "../src/lib/filings";
import { secUserAgent } from "../src/lib/sec";
import { parseCompanyFacts } from "../src/lib/secFinancials";
import { SAMPLE_DIR } from "../src/lib/secSampleShared";
import { segmentHistory } from "../src/lib/segmentHistory";
import type { SegmentFacts } from "../src/lib/segments";
import type { Reader } from "../src/lib/reportPass";
import { readReport, reportsOf, sampleSegments } from "../src/lib/segmentsData";

const log = (event: string, extra: Record<string, unknown> = {}) => console.log(JSON.stringify({ event: `recordSegments_${event}`, ...extra }));

// Straight to sec.gov (the app's client answers from the sample in demo mode), at most 7 requests a second.
let next = 0;
async function get(url: string): Promise<string> {
  for (let tries = 1; ; tries++) {
    const at = Math.max(Date.now(), next);
    next = at + 140;
    await new Promise((r) => setTimeout(r, at - Date.now()));
    const res = await fetch(url, { headers: { "User-Agent": secUserAgent() }, signal: AbortSignal.timeout(120_000) });
    if (res.ok) return res.text();
    if (res.status === 404 || tries === 3) throw Object.assign(new Error(`HTTP ${res.status} for ${url}`), { status: res.status });
    await new Promise((r) => setTimeout(r, 2_000));
  }
}
const reader: Reader = { text: get, json: async (url) => JSON.parse(await get(url)) };

async function main() {
  const dir = path.join(SAMPLE_DIR, "submissions");
  await mkdir(path.join(SAMPLE_DIR, "segments"), { recursive: true });
  for (const file of await readdir(dir)) {
    const sub = JSON.parse(await readFile(path.join(dir, file), "utf8")) as { cik: string; filings: { recent: Parameters<typeof parseFilings>[0] } };
    const cik = Number(sub.cik);
    const fin = parseCompanyFacts(JSON.parse(await readFile(path.join(SAMPLE_DIR, "facts", file), "utf8")));
    const queue = reportsOf(fin, parseFilings(sub.filings.recent));
    const order = queue.map((r) => r.accn);
    const facts = new Map<string, SegmentFacts>();
    await Promise.all(
      Array.from({ length: 3 }, async () => {
        for (let r = queue.shift(); r; r = queue.shift()) facts.set(r.accn, await readReport(cik, r, new Set([...facts.values()].flatMap((f) => Object.keys(f.names))), reader));
      }),
    );
    const all = order.map((a) => facts.get(a)!);
    const body = gzipSync(JSON.stringify(all), { level: 9 });
    await writeFile(path.join(SAMPLE_DIR, sampleSegments(cik)), body);
    log("company", { cik, reports: all.length, lines: segmentHistory(all, fin.annual.periods, fin.quarterly.periods).lines.length, bytes: body.length });
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
