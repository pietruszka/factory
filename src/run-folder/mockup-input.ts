import { readFileSync, statSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { crc32 } from 'node:zlib';

import { refused } from '../platform/errors.js';
import { sha256Of } from './evidence-input.js';

const MAX_BYTES = 10 * 1024 * 1024;
const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** The file of `--mockup`, read once, before anything else happens. */
export interface MockupInput {
  /** Absolute. `factory run` reads it again to see a change. */
  path: string;
  bytes: Buffer;
  sha256: string;
  /** Pixel size from the PNG header. It is the viewport the mockup was drawn for. */
  width: number;
  height: number;
}

/** The pixel size of a whole PNG, or undefined when a chunk is cut off, fails its CRC, or IHDR, IDAT or IEND is missing. */
function pngSize(bytes: Buffer): { width: number; height: number } | undefined {
  let size: { width: number; height: number } | undefined;
  let data = false;
  // Each chunk is a length, a four-byte type, the data and a CRC of type and data.
  for (let at = SIGNATURE.length; at + 12 <= bytes.length; ) {
    const end = at + 8 + bytes.readUInt32BE(at);
    if (end + 4 > bytes.length || crc32(bytes.subarray(at + 4, end)) !== bytes.readUInt32BE(end)) return undefined;
    const type = bytes.toString('latin1', at + 4, at + 8);
    if (size === undefined) {
      if (type !== 'IHDR' || end - at !== 21) return undefined;
      size = { width: bytes.readUInt32BE(at + 8), height: bytes.readUInt32BE(at + 12) };
      if (size.width === 0 || size.height === 0) return undefined;
    }
    if (type === 'IDAT') data = true;
    if (type === 'IEND') return data ? size : undefined;
    at = end + 4;
  }
  return undefined;
}

/** Reads the `--mockup` file, or refuses it (exit 2): no such file, unreadable, not a whole PNG, or more than 10 MiB. */
export function readMockupInput(cwd: string, file: string): MockupInput {
  const path = resolve(cwd, file);
  const name = basename(path);
  const refuse = (code: string, message: string) =>
    refused({ code, message, where: '--mockup', next: 'Pass one PNG file of at most 10 MiB.' });
  const stats = statSync(path, { throwIfNoEntry: false });
  if (stats?.isFile() !== true) throw refuse('mockup_missing', `The mockup file ${path} does not exist or is not a file.`);
  if (stats.size > MAX_BYTES) throw refuse('mockup_too_large', `The mockup file ${name} is ${stats.size} bytes. The limit is ${MAX_BYTES}.`);
  let bytes: Buffer;
  try {
    bytes = readFileSync(path);
  } catch {
    throw refuse('mockup_unreadable', `The mockup file ${name} cannot be read.`);
  }
  if (!bytes.subarray(0, SIGNATURE.length).equals(SIGNATURE)) throw refuse('mockup_type', `The mockup file ${name} is not a PNG.`);
  const size = pngSize(bytes);
  if (size === undefined) throw refuse('mockup_unreadable', `The mockup file ${name} is a damaged or incomplete PNG.`);
  return { path, bytes, sha256: sha256Of(bytes), ...size };
}
