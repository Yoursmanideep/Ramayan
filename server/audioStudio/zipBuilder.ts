import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';

export interface ZipInputEntry {
  filePath: string;
  archiveName?: string;
}

function getDosDateTime(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, date.getFullYear());
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const mins = date.getMinutes();
  const secs = Math.floor(date.getSeconds() / 2);

  const dosTime = ((hours & 0x1f) << 11) | ((mins & 0x3f) << 5) | (secs & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { dosTime, dosDate };
}

/**
 * Pure Node.js PKZIP archive builder using `node:zlib` (no external `zip` binary needed).
 * Deflates compressible text/WAV assets and safely stores already-compressed streams if larger.
 */
export async function buildZipArchive(
  entries: ZipInputEntry[],
  outputZipPath: string
): Promise<void> {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;
  let count = 0;

  for (const entry of entries) {
    const rawData = await fs.readFile(entry.filePath);
    const stat = await fs.stat(entry.filePath);
    const name = path.basename(entry.archiveName || entry.filePath);
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = zlib.crc32(rawData) >>> 0;
    const { dosTime, dosDate } = getDosDateTime(stat.mtime);

    const ext = path.extname(name).toLowerCase();
    const shouldTryDeflate = ext !== '.mp3' && ext !== '.zip' && ext !== '.mkv' && ext !== '.mp4';
    let method = 0; // 0 = STORE, 8 = DEFLATE
    let payload: Buffer = rawData;

    if (shouldTryDeflate && rawData.length > 64) {
      const deflated = zlib.deflateRawSync(rawData, { level: 6 });
      if (deflated.length < rawData.length) {
        method = 8;
        payload = deflated;
      }
    }

    // UTF-8 filename flag (bit 11 = 0x0800)
    const flags = 0x0800;

    // Local File Header (30 bytes + filename)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed: 2.0
    localHeader.writeUInt16LE(flags, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(rawData.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra len

    localParts.push(localHeader, nameBuf, payload);

    // Central Directory File Header (46 bytes + filename)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(flags, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(rawData.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra len
    centralHeader.writeUInt16LE(0, 32); // comment len
    centralHeader.writeUInt16LE(0, 34); // disk number start
    centralHeader.writeUInt16LE(0, 36); // internal attrs
    centralHeader.writeUInt32LE(0, 38); // external attrs
    centralHeader.writeUInt32LE(offset, 42); // relative offset of local header

    centralParts.push(centralHeader, nameBuf);

    offset += localHeader.length + nameBuf.length + payload.length;
    count += 1;
  }

  const centralDirSize = centralParts.reduce((sum, b) => sum + b.length, 0);

  // End of Central Directory Record (22 bytes)
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4); // disk number
  eocd.writeUInt16LE(0, 6); // central dir disk
  eocd.writeUInt16LE(count, 8);
  eocd.writeUInt16LE(count, 10);
  eocd.writeUInt32LE(centralDirSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20); // comment len

  const finalZip = Buffer.concat([...localParts, ...centralParts, eocd]);
  await fs.writeFile(outputZipPath, finalZip);
}
