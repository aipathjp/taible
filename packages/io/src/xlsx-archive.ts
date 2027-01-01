import { crc32 } from './zip.js';
import { inflateBounded } from './inflate.js';
import { checkLimit, type XlsxReadLimits } from './import-limits.js';

const decoder = new TextDecoder();
const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;

interface Entry {
  method: number;
  compressed: Uint8Array;
  size: number;
  crc: number;
}

/** Match a complete end record, including its optional ZIP comment. */
function endRecord(view: DataView): number {
  const start = view.byteLength - 22;
  if (start < 0) throw new Error('xlsx: not a zip file (too small)');
  const min = Math.max(0, start - 0xffff);
  for (let pos = start; pos >= min; pos--) {
    if (view.getUint32(pos, true) === EOCD_SIGNATURE && pos + view.getUint16(pos + 20, true) === start) {
      return pos;
    }
  }
  throw new Error('xlsx: not a zip file (no end-of-central-directory record)');
}

/**
 * Check the archive directory before decompressing any part. The returned
 * reader charges actual bytes again for every access, including repeated
 * worksheet references. Paths are map keys only, never filesystem paths.
 */
export function openXlsxArchive(bytes: Uint8Array, limits: Required<XlsxReadLimits>) {
  checkLimit('maxInputBytes', bytes.length, limits.maxInputBytes);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = endRecord(view);
  const count = view.getUint16(end + 10, true);
  checkLimit('maxEntries', count, limits.maxEntries);
  const directory = view.getUint32(end + 16, true);
  if (directory + view.getUint32(end + 12, true) !== end || view.getUint16(end + 8, true) !== count) {
    throw new Error('xlsx: corrupt central directory size');
  }

  const entries = new Map<string, Entry>();
  let declared = 0;
  let pos = directory;
  for (let i = 0; i < count; i++) {
    if (pos + 46 > end || view.getUint32(pos, true) !== CENTRAL_SIGNATURE) {
      throw new Error('xlsx: corrupt central directory header');
    }
    const method = view.getUint16(pos + 10, true);
    const crc = view.getUint32(pos + 16, true);
    const compressedSize = view.getUint32(pos + 20, true);
    const size = view.getUint32(pos + 24, true);
    checkLimit('maxEntryBytes', size, limits.maxEntryBytes);
    checkLimit('maxTotalBytes', declared += size, limits.maxTotalBytes);
    const nameEnd = pos + 46 + view.getUint16(pos + 28, true);
    const next = nameEnd + view.getUint16(pos + 30, true) + view.getUint16(pos + 32, true);
    if (next > end) throw new Error('xlsx: truncated directory entry');
    const name = decoder.decode(bytes.subarray(pos + 46, nameEnd));
    if (entries.has(name)) throw new Error('xlsx: duplicate archive entry');
    const off = view.getUint32(pos + 42, true);
    if (off + 30 > directory || view.getUint32(off, true) !== LOCAL_SIGNATURE) {
      throw new Error('xlsx: corrupt local file header');
    }
    if ((view.getUint16(pos + 8, true) | view.getUint16(off + 6, true)) & 1) {
      throw new Error('xlsx: encrypted archive entries are unsupported');
    }
    const localNameEnd = off + 30 + view.getUint16(off + 26, true);
    const start = localNameEnd + view.getUint16(off + 28, true);
    if (start + compressedSize > directory || view.getUint16(off + 8, true) !== method ||
        decoder.decode(bytes.subarray(off + 30, localNameEnd)) !== name) {
      throw new Error('xlsx: inconsistent local file header');
    }
    entries.set(name, { method, size, crc, compressed: bytes.subarray(start, start + compressedSize) });
    pos = next;
  }
  if (pos !== end) throw new Error('xlsx: inconsistent directory count');

  let expanded = 0;
  return (name: string): string | undefined => {
    const entry = entries.get(name);
    if (!entry) return undefined;
    const { method, compressed } = entry;
    let data: Uint8Array;
    if (method === 0) {
      checkLimit('maxEntryBytes', compressed.length, limits.maxEntryBytes);
      checkLimit('maxTotalBytes', expanded + compressed.length, limits.maxTotalBytes);
      data = compressed;
    } else if (method === 8) {
      const { maxEntryBytes, maxTotalBytes } = limits;
      data = inflateBounded(compressed, maxEntryBytes <= maxTotalBytes - expanded
        ? { key: 'maxEntryBytes', maximum: maxEntryBytes, used: 0 }
        : { key: 'maxTotalBytes', maximum: maxTotalBytes, used: expanded });
    } else {
      throw new Error('xlsx: unsupported compression method ' + method);
    }
    if (data.length !== entry.size || crc32(data) !== entry.crc) throw new Error('xlsx: corrupt archive entry');
    expanded += data.length;
    return decoder.decode(data);
  };
}
