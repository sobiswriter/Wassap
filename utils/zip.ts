/**
 * Lightweight, zero-dependency ZIP archive creator for the browser.
 * Uses standard ZIP format (Store mode / uncompressed) with CRC32.
 * Universally readable by Windows Explorer, macOS Archive Utility, Linux, Android, and 7-Zip.
 */

// Standard CRC32 lookup table
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[n] = c >>> 0;
}

export function computeCRC32(data: Uint8Array): number {
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < data.length; i++) {
    crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ data[i]) & 0xFF];
  }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

export interface ZipEntry {
  name: string;
  data: Uint8Array | string;
}

function buildZipParts(entries: ZipEntry[]): { parts: Uint8Array[]; totalSize: number } {
  const encoder = new TextEncoder();
  const fileRecords: {
    nameBytes: Uint8Array;
    dataBytes: Uint8Array;
    crc: number;
    offset: number;
  }[] = [];

  const parts: Uint8Array[] = [];
  let totalLocalSize = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name.replace(/\\/g, '/'));
    const dataBytes = typeof entry.data === 'string' ? encoder.encode(entry.data) : entry.data;
    const crc = computeCRC32(dataBytes);

    const header = new Uint8Array(30 + nameBytes.length);
    const view = new DataView(header.buffer);
    view.setUint32(0, 0x04034B50, true); // Local file header signature
    view.setUint16(4, 20, true);         // Version needed (2.0)
    view.setUint16(6, 0x0800, true);     // General purpose bit flag (UTF-8)
    view.setUint16(8, 0, true);          // Compression: 0 (Store)
    view.setUint16(10, 0, true);         // Mod time
    view.setUint16(12, 0, true);         // Mod date
    view.setUint32(14, crc, true);       // CRC32
    view.setUint32(18, dataBytes.length, true); // Compressed size
    view.setUint32(22, dataBytes.length, true); // Uncompressed size
    view.setUint16(26, nameBytes.length, true); // Filename length
    view.setUint16(28, 0, true);         // Extra field length
    header.set(nameBytes, 30);

    parts.push(header, dataBytes);

    fileRecords.push({
      nameBytes,
      dataBytes,
      crc,
      offset: totalLocalSize,
    });

    totalLocalSize += header.length + dataBytes.length;
  }

  let centralDirSize = 0;
  for (const record of fileRecords) {
    centralDirSize += 46 + record.nameBytes.length;
  }

  const trailer = new Uint8Array(centralDirSize + 22);
  const trailerView = new DataView(trailer.buffer);
  let pos = 0;

  for (const record of fileRecords) {
    trailerView.setUint32(pos, 0x02014B50, true); // Central directory file header signature
    trailerView.setUint16(pos + 4, 20, true);     // Version made by
    trailerView.setUint16(pos + 6, 20, true);     // Version needed
    trailerView.setUint16(pos + 8, 0x0800, true); // Bit flag (UTF-8)
    trailerView.setUint16(pos + 10, 0, true);     // Compression: Store
    trailerView.setUint16(pos + 12, 0, true);     // Mod time
    trailerView.setUint16(pos + 14, 0, true);     // Mod date
    trailerView.setUint32(pos + 16, record.crc, true); // CRC32
    trailerView.setUint32(pos + 20, record.dataBytes.length, true); // Compressed size
    trailerView.setUint32(pos + 24, record.dataBytes.length, true); // Uncompressed size
    trailerView.setUint16(pos + 28, record.nameBytes.length, true); // Filename length
    trailerView.setUint16(pos + 30, 0, true);     // Extra field length
    trailerView.setUint16(pos + 32, 0, true);     // File comment length
    trailerView.setUint16(pos + 34, 0, true);     // Disk number start
    trailerView.setUint16(pos + 36, 0, true);     // Internal file attributes
    trailerView.setUint32(pos + 38, 0, true);     // External file attributes
    trailerView.setUint32(pos + 42, record.offset, true); // Relative offset of local header
    pos += 46;

    trailer.set(record.nameBytes, pos);
    pos += record.nameBytes.length;
  }

  trailerView.setUint32(pos, 0x06054B50, true); // EOCD signature
  trailerView.setUint16(pos + 4, 0, true);      // Number of this disk
  trailerView.setUint16(pos + 6, 0, true);      // Disk where central directory starts
  trailerView.setUint16(pos + 8, fileRecords.length, true);  // Number of CD records on this disk
  trailerView.setUint16(pos + 10, fileRecords.length, true); // Total number of CD records
  trailerView.setUint32(pos + 12, centralDirSize, true);     // Size of central directory
  trailerView.setUint32(pos + 16, totalLocalSize, true);     // Offset of start of CD
  trailerView.setUint16(pos + 20, 0, true);     // Comment length

  parts.push(trailer);
  return { parts, totalSize: totalLocalSize + trailer.length };
}

/**
 * Returns ZIP parts ready for `new Blob(parts, { type: 'application/zip' })` without
 * allocating a single giant contiguous buffer for large media bundles.
 */
export function createZipBlobParts(entries: ZipEntry[]): BlobPart[] {
  return buildZipParts(entries).parts as BlobPart[];
}

export function createZipArchive(entries: ZipEntry[]): Uint8Array {
  const { parts, totalSize } = buildZipParts(entries);
  const buffer = new Uint8Array(totalSize);
  let pos = 0;
  for (const part of parts) {
    buffer.set(part, pos);
    pos += part.length;
  }
  return buffer;
}

/**
 * Converts a base64 or data URL string to a Uint8Array.
 */
export function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const base64Index = dataUrl.indexOf(';base64,');
  const base64Str = base64Index !== -1 ? dataUrl.slice(base64Index + 8) : dataUrl;
  const binaryStr = atob(base64Str);
  const bytes = new Uint8Array(binaryStr.length);
  for (let i = 0; i < binaryStr.length; i++) {
    bytes[i] = binaryStr.charCodeAt(i);
  }
  return bytes;
}

export interface ParsedZipEntry {
  name: string;
  data: Uint8Array;
}

const latin1Decode = (bytes: Uint8Array) => {
  let out = '';
  for (let i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
  return out;
};

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('This browser cannot open compressed zip files. Try a Store-mode zip or a newer browser.');
  }
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw' as CompressionFormat));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/**
 * Reads a ZIP archive (Store and Deflate methods). Sizes come from the central directory, so
 * archives that use data descriptors work too. ZIP64, encryption and other methods are rejected.
 */
export async function parseZipArchive(bytes: Uint8Array): Promise<ParsedZipEntry[]> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const minEocd = 22;
  if (bytes.length < minEocd) throw new Error('Not a zip file: too small.');

  let eocd = -1;
  const searchStart = Math.max(0, bytes.length - minEocd - 0xFFFF);
  for (let i = bytes.length - minEocd; i >= searchStart; i--) {
    if (view.getUint32(i, true) === 0x06054B50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Not a zip file: end of central directory not found.');

  const totalEntries = view.getUint16(eocd + 10, true);
  const cdSize = view.getUint32(eocd + 12, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  if (totalEntries === 0xFFFF || cdSize === 0xFFFFFFFF || cdOffset === 0xFFFFFFFF) {
    throw new Error('ZIP64 archives are not supported.');
  }
  if (cdOffset + cdSize > bytes.length) throw new Error('Zip file is truncated or damaged.');

  const utf8 = new TextDecoder('utf-8');
  const results: ParsedZipEntry[] = [];
  let pos = cdOffset;
  for (let n = 0; n < totalEntries; n++) {
    if (pos + 46 > bytes.length || view.getUint32(pos, true) !== 0x02014B50) {
      throw new Error('Zip central directory is damaged.');
    }
    const flags = view.getUint16(pos + 8, true);
    const method = view.getUint16(pos + 10, true);
    const crc = view.getUint32(pos + 16, true);
    const compressedSize = view.getUint32(pos + 20, true);
    const uncompressedSize = view.getUint32(pos + 24, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localOffset = view.getUint32(pos + 42, true);
    const nameBytes = bytes.subarray(pos + 46, pos + 46 + nameLen);
    const name = (flags & 0x0800) ? utf8.decode(nameBytes) : latin1Decode(nameBytes);
    pos += 46 + nameLen + extraLen + commentLen;

    if (compressedSize === 0xFFFFFFFF || uncompressedSize === 0xFFFFFFFF || localOffset === 0xFFFFFFFF) {
      throw new Error('ZIP64 archives are not supported.');
    }
    if (flags & 0x0001) throw new Error(`"${name}" is encrypted; encrypted zips are not supported.`);
    if (method !== 0 && method !== 8) throw new Error(`"${name}" uses an unsupported compression method (${method}).`);
    if (localOffset + 30 > bytes.length || view.getUint32(localOffset, true) !== 0x04034B50) {
      throw new Error(`Zip entry "${name}" is damaged.`);
    }
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    if (dataStart + compressedSize > bytes.length) throw new Error(`Zip entry "${name}" is truncated.`);
    const raw = bytes.subarray(dataStart, dataStart + compressedSize);

    // Directory entries carry no data.
    if (name.endsWith('/') && compressedSize === 0) continue;

    const data = method === 0 ? raw : await inflateRaw(raw);
    if (data.length !== uncompressedSize || computeCRC32(data) !== crc) {
      throw new Error(`Zip entry "${name}" failed its integrity check.`);
    }
    results.push({ name, data });
  }
  return results;
}
