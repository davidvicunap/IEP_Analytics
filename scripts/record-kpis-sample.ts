// Records what the sample companies' reports say in words into demo/sec-sample/kpis/
// (lib/companyKpis.ts): five years of 10-Ks and 10-Qs and each year's last press release, read by
// the app's own parser and rules (public domain).
//   npx tsx scripts/record-kpis-sample.ts
// Talks to sec.gov only (no FMP): up to 35 requests a company, about two minutes in all. Run it
// again when the rules change (KPI_VERSION).
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { kpiLines, type KpiFacts } from "../src/lib/companyKpis";
import { kpiReportsOf, readKpis, sampleKpis } from "../src/lib/companyKpisData";
import { parseFilings } from "../src/lib/filings";
import { secUserAgent } from "../src/lib/sec";
import { parseCompanyFacts } from "../src/lib/secFinancials";
import { SAMPLE_DIR } from "../src/lib/secSampleShared";

const log = (event: string, extra: Record<string, unknown> = {}) => console.log(JSON.stringify({ event: `recordKpis_${event}`, ...extra }));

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

async function main() {
  const dir = path.join(SAMPLE_DIR, "submissions");
  await mkdir(path.join(SAMPLE_DIR, "kpis"), { recursive: true });
  for (const file of await readdir(dir)) {
    const sub = JSON.parse(await readFile(path.join(dir, file), "utf8")) as { cik: string; filings: { recent: Parameters<typeof parseFilings>[0] } };
    const cik = Number(sub.cik);
    const fin = parseCompanyFacts(JSON.parse(await readFile(path.join(SAMPLE_DIR, "facts", file), "utf8")));
    const refs = kpiReportsOf(fin, parseFilings(sub.filings.recent));
    const queue = [...refs];
    const facts = new Map<string, KpiFacts>();
    await Promise.all(
      Array.from({ length: 3 }, async () => {
        for (let r = queue.shift(); r; r = queue.shift()) facts.set(r.accn, await readKpis(cik, r, get));
      }),
    );
    const all = refs.map((r) => facts.get(r.accn)!);
    const body = gzipSync(JSON.stringify(all), { level: 9 });
    await writeFile(path.join(SAMPLE_DIR, sampleKpis(cik)), body);
    log("company", { cik, reports: all.length, lines: kpiLines(all, fin.annual.periods, fin.quarterly.periods).length, bytes: body.length });
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
