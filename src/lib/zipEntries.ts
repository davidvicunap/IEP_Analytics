// Reading a zip archive in pieces: the directory at its end says where each file starts, so a
// large archive on a server that answers byte ranges can be read one file at a time, and a file
// can be inflated as it streams. Pure: the caller fetches the bytes. Follows PKWARE's APPNOTE
// (sections 4.3.6–4.3.16, zip64 in 4.3.14–4.3.15 and 4.5.3).

export interface ZipEntry {
  name: string;
  /** 0 stored, 8 deflated. */
  method: number;
  compressedSize: number;
  size: number;
  /** Where the file's local header starts. */
  offset: number;
}

export interface ZipDirectory {
  offset: number;
  size: number;
  entries: number;
}

/** Bytes to fetch from the end of an archive to be sure of finding its directory's record. */
export const TAIL_BYTES = 22 + 0xffff + 20;

const EOCD = 0x06054b50;
const ZIP64_LOCATOR = 0x07064b50;
const ZIP64_EOCD = 0x06064b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const MAX32 = 0xffffffff;

const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const u64 = (v: DataView, at: number) => Number(v.getBigUint64(at, true));

/**
 * The directory's place from the archive's last bytes (`tail`, which ends at byte `fileSize`).
 * A zip64 archive points to its zip64 record: `needs` is where to read it when it isn't in the tail.
 */
export function findDirectory(tail: Uint8Array, fileSize: number): ZipDirectory | { needs: number } | null {
  const v = view(tail);
  const base = fileSize - tail.length;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (v.getUint32(i, true) !== EOCD) continue;
    const entries = v.getUint16(i + 10, true);
    const size = v.getUint32(i + 12, true);
    const offset = v.getUint32(i + 16, true);
    if (entries !== 0xffff && size !== MAX32 && offset !== MAX32) return { offset, size, entries };
    // zip64: the locator sits just before the record and gives the zip64 record's place.
    const loc = i - 20;
    if (loc < 0 || v.getUint32(loc, true) !== ZIP64_LOCATOR) return null;
    const at = u64(v, loc + 8);
    if (at < base) return { needs: at };
    return readZip64(tail.subarray(at - base));
  }
  return null;
}

/** The zip64 end-of-directory record (bytes starting at it). */
export function readZip64(record: Uint8Array): ZipDirectory | null {
  const v = view(record);
  if (record.length < 56 || v.getUint32(0, true) !== ZIP64_EOCD) return null;
  return { entries: u64(v, 32), size: u64(v, 40), offset: u64(v, 48) };
}

/** The files the central directory lists. */
export function readDirectory(dir: Uint8Array): ZipEntry[] {
  const v = view(dir);
  const out: ZipEntry[] = [];
  const decoder = new TextDecoder();
  let i = 0;
  while (i + 46 <= dir.length && v.getUint32(i, true) === CENTRAL) {
    const method = v.getUint16(i + 10, true);
    let compressedSize = v.getUint32(i + 20, true);
    let size = v.getUint32(i + 24, true);
    const nameLen = v.getUint16(i + 28, true);
    const extraLen = v.getUint16(i + 30, true);
    const commentLen = v.getUint16(i + 32, true);
    let offset = v.getUint32(i + 42, true);
    const name = decoder.decode(dir.subarray(i + 46, i + 46 + nameLen));
    // zip64 sizes and offset, in this order, for the fields that hold 0xFFFFFFFF.
    let e = i + 46 + nameLen;
    const end = e + extraLen;
    while (e + 4 <= end) {
      const id = v.getUint16(e, true);
      const len = v.getUint16(e + 2, true);
      if (id === 0x0001) {
        let at = e + 4;
        if (size === MAX32) {
          size = u64(v, at);
          at += 8;
        }
        if (compressedSize === MAX32) {
          compressedSize = u64(v, at);
          at += 8;
        }
        if (offset === MAX32) offset = u64(v, at);
      }
      e += 4 + len;
    }
    out.push({ name, method, compressedSize, size, offset });
    i = end + commentLen;
  }
  return out;
}

/** How far past a file's local header its data starts (the header's own name and extra lengths). */
export function localDataStart(header: Uint8Array): number | null {
  const v = view(header);
  if (header.length < 30 || v.getUint32(0, true) !== LOCAL) return null;
  return 30 + v.getUint16(26, true) + v.getUint16(28, true);
}
