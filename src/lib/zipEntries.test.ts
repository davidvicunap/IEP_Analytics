import { inflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { writeZip } from "./__fixtures__/zipWriter";
import { findDirectory, localDataStart, readDirectory, readZip64, TAIL_BYTES, type ZipDirectory } from "./zipEntries";

const files = [
  { name: "COVERPAGE.tsv", data: "ACCESSION_NUMBER\tFILINGMANAGER_NAME\n0001-26-1\tA Fund\n" },
  { name: "INFOTABLE.tsv", data: "x\t".repeat(5_000) },
  { name: "readme.txt", data: "stored as is", store: true },
];

/** Reads every file back the way the job does: directory, then each file's local header and data. */
function readBack(zip: Uint8Array, tailLen = TAIL_BYTES) {
  const tail = zip.subarray(Math.max(0, zip.length - tailLen));
  let dir = findDirectory(tail, zip.length);
  if (dir && "needs" in dir) dir = readZip64(zip.subarray(dir.needs, dir.needs + 56));
  const d = dir as ZipDirectory;
  const entries = readDirectory(zip.subarray(d.offset, d.offset + d.size));
  return entries.map((e) => {
    const start = e.offset + localDataStart(zip.subarray(e.offset, e.offset + 30))!;
    const raw = zip.subarray(start, start + e.compressedSize);
    return { name: e.name, method: e.method, size: e.size, text: Buffer.from(e.method === 8 ? inflateRawSync(raw) : raw).toString("utf8") };
  });
}

describe("reading a zip in pieces", () => {
  it("finds the directory at the end and every file's data past its own local header", () => {
    const back = readBack(writeZip(files));
    expect(back.map((b) => b.name)).toEqual(files.map((f) => f.name));
    expect(back.map((b) => b.text)).toEqual(files.map((f) => f.data));
    expect(back.map((b) => b.method)).toEqual([8, 8, 0]);
    expect(back[1].size).toBe(10_000);
  });

  it("looks back past a comment for the directory's record", () => {
    const zip = writeZip(files, { comment: "SEC data set" });
    expect(readBack(zip).map((b) => b.text)).toEqual(files.map((f) => f.data));
  });

  it("follows zip64 records and sizes", () => {
    const zip = writeZip(files, { zip64: true });
    expect(readBack(zip).map((b) => b.text)).toEqual(files.map((f) => f.data));
    // With only the last bytes in hand, it says where the zip64 record is.
    const dir = findDirectory(zip.subarray(zip.length - 22 - 20), zip.length);
    expect(dir && "needs" in dir && dir.needs).toBeGreaterThan(0);
  });

  it("says when bytes aren't a zip", () => {
    expect(findDirectory(new Uint8Array(100), 100)).toBeNull();
    expect(localDataStart(new Uint8Array(30))).toBeNull();
    expect(readDirectory(new Uint8Array(10))).toEqual([]);
  });
});
