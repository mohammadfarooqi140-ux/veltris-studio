/** Minimal ZIP (OPC container) writer/reader for 3MF. Writer stores entries
 * deflated (stored when deflate would not shrink the entry). Reader supports stored
 * and deflate (method 8) via node:zlib, verifies CRC-32 and sizes, rejects
 * zip64 / encryption / multi-disk rather than guessing. No external deps. */
import { deflateRawSync, inflateRawSync } from 'node:zlib';

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of data) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export interface ZipEntry { name: string; data: Uint8Array }

export const ZIP_MAX_ENTRIES = 10_000;
export const ZIP_MAX_NAME_BYTES = 1024;

/** Reject traversal in every spelling a downstream extractor might honour:
 * forward-slash `..`, backslash separators (`..\\evil`, `C:\\evil`),
 * drive-letter and rooted paths, NUL/control characters, oversize names. */
function checkEntryName(name: string): void {
  if (!name || name.length > ZIP_MAX_NAME_BYTES
      || new TextEncoder().encode(name).length > ZIP_MAX_NAME_BYTES)
    throw new Error(`zip: entry name empty or over ${ZIP_MAX_NAME_BYTES} bytes: ${name.slice(0, 64)}`);
  if (name.includes('\\') || name.startsWith('/') || /^[A-Za-z]:/.test(name)
      || /[\u0000-\u001f\u007f]/.test(name)
      || name.split('/').some(seg => seg === '..'))
    throw new Error(`zip: unsafe entry name ${name}`);
}

export function writeZip(entries: ZipEntry[]): Uint8Array {
  if (!Array.isArray(entries) || entries.length > ZIP_MAX_ENTRIES)
    throw new Error(`zip: entry count exceeds limit ${ZIP_MAX_ENTRIES}`);
  const seen = new Set<string>();
  for (const e of entries) {
    checkEntryName(e.name);
    if (seen.has(e.name)) throw new Error(`zip: duplicate entry name ${e.name}`);
    seen.add(e.name);
  }
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = []; const central: Uint8Array[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = enc.encode(e.name); const crc = crc32(e.data);
    // Deflate (method 8) when it wins: 3MF model XML compresses ~10x, and
    // every 3MF reader handles deflate (it is the OPC norm). Stored only
    // for tiny/incompressible entries.
    const deflated = e.data.length > 64 ? new Uint8Array(deflateRawSync(e.data, { level: 6 })) : null;
    const method = deflated && deflated.length < e.data.length ? 8 : 0;
    const payload = method === 8 ? deflated! : e.data;
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true);
    local.setUint16(6, 0x0800, true); // UTF-8 names
    local.setUint16(8, method, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, payload.length, true); local.setUint32(22, e.data.length, true);
    local.setUint16(26, name.length, true);
    chunks.push(new Uint8Array(local.buffer), name, payload);
    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true); cen.setUint16(4, 20, true); cen.setUint16(6, 20, true);
    cen.setUint16(8, 0x0800, true); cen.setUint16(10, method, true);
    cen.setUint32(16, crc, true);
    cen.setUint32(20, payload.length, true); cen.setUint32(24, e.data.length, true);
    cen.setUint16(28, name.length, true); cen.setUint32(42, offset, true);
    central.push(new Uint8Array(cen.buffer), name);
    offset += 30 + name.length + payload.length;
  }
  const centralSize = central.reduce((s, c) => s + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true);
  end.setUint32(12, centralSize, true); end.setUint32(16, offset, true);
  const all = [...chunks, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((s, c) => s + c.length, 0));
  let p = 0; for (const c of all) { out.set(c, p); p += c.length; }
  return out;
}

export function readZip(bytes: Uint8Array, maxTotalBytes = 256 * 1024 * 1024): ZipEntry[] {
  if (!Number.isSafeInteger(maxTotalBytes) || maxTotalBytes <= 0)
    throw new Error('zip: maxTotalBytes must be a positive integer');
  if (bytes.length < 22) throw new Error('zip: file too small');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // Find End Of Central Directory (scan last 64KiB + 22).
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65536); i--)
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('zip: end of central directory not found (not a zip/3MF file)');
  // Multi-disk archives would need disk-relative offsets; reject rather
  // than misread. (EOCD: disk number, central-directory disk, entries on
  // this disk must agree with the total.)
  if (view.getUint16(eocd + 10, true) > ZIP_MAX_ENTRIES)
    throw new Error(`zip: entry count ${view.getUint16(eocd + 10, true)} exceeds limit ${ZIP_MAX_ENTRIES}`);
  if (view.getUint16(eocd + 4, true) !== 0 || view.getUint16(eocd + 6, true) !== 0
      || view.getUint16(eocd + 8, true) !== view.getUint16(eocd + 10, true))
    throw new Error('zip: multi-disk archives are not supported');
  const commentLen = view.getUint16(eocd + 20, true);
  if (eocd + 22 + commentLen !== bytes.length)
    throw new Error('zip: end of central directory comment length mismatch (trailing data?)');
  const count = view.getUint16(eocd + 10, true);
  const centralSize = view.getUint32(eocd + 12, true);
  const centralOffset = view.getUint32(eocd + 16, true);
  if (count === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff)
    throw new Error('zip: zip64 archives are not supported');
  if (centralOffset + centralSize > eocd) throw new Error('zip: central directory out of bounds');
  if (count > ZIP_MAX_ENTRIES)
    throw new Error(`zip: entry count ${count} exceeds limit ${ZIP_MAX_ENTRIES}`);
  const dec = new TextDecoder();
  const out: ZipEntry[] = []; const seen = new Set<string>(); let total = 0; let p = centralOffset;
  for (let i = 0; i < count; i++) {
    if (p + 46 > bytes.length || view.getUint32(p, true) !== 0x02014b50)
      throw new Error('zip: corrupt central directory');
    const flags = view.getUint16(p + 8, true);
    const method = view.getUint16(p + 10, true);
    const crc = view.getUint32(p + 16, true);
    const compSize = view.getUint32(p + 20, true);
    const size = view.getUint32(p + 24, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const localOffset = view.getUint32(p + 42, true);
    if (flags & 1) throw new Error('zip: encrypted entries are not supported');
    if (compSize === 0xffffffff || size === 0xffffffff || localOffset === 0xffffffff)
      throw new Error('zip: zip64 entries are not supported');
    if (nameLen > ZIP_MAX_NAME_BYTES || p + 46 + nameLen + extraLen + commentLen > eocd)
      throw new Error('zip: central directory entry name/extra/comment out of bounds');
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    checkEntryName(name);
    if (seen.has(name)) throw new Error(`zip: duplicate entry name ${name}`);
    seen.add(name);
    total += size;
    if (total > maxTotalBytes) throw new Error(`zip: uncompressed size exceeds ${maxTotalBytes} bytes`);
    if (localOffset + 30 > bytes.length || view.getUint32(localOffset, true) !== 0x04034b50)
      throw new Error(`zip: corrupt local header for ${name}`);
    const lNameLen = view.getUint16(localOffset + 26, true);
    const lExtraLen = view.getUint16(localOffset + 28, true);
    // Central and local names must agree; a mismatch is how some
    // extractor-differential attacks hide a second name from scanners.
    if (localOffset + 30 + lNameLen > bytes.length
        || dec.decode(bytes.subarray(localOffset + 30, localOffset + 30 + lNameLen)) !== name)
      throw new Error(`zip: local/central entry name mismatch for ${name}`);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    if (dataStart + compSize > bytes.length) throw new Error(`zip: entry ${name} is truncated`);
    const comp = bytes.subarray(dataStart, dataStart + compSize);
    let data: Uint8Array;
    if (method === 0) data = comp.slice();
    else if (method === 8) {
      try { data = new Uint8Array(inflateRawSync(comp, { maxOutputLength: size })); }
      catch { throw new Error(`zip: deflate stream for ${name} is corrupt`); }
    } else throw new Error(`zip: unsupported compression method ${method} for ${name}`);
    if (data.length !== size) throw new Error(`zip: entry ${name} size mismatch`);
    if (crc32(data) !== crc) throw new Error(`zip: entry ${name} CRC mismatch`);
    out.push({ name, data });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}
