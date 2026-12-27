import { readFileSync, statSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';

import { refused } from '../platform/errors.js';
import { writeSecureFile } from '../run-folder/files.js';

const MAX_BYTES = 10 * 1024 * 1024;
const EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp']);

export interface Reference {
  name: string;
  bytes: Buffer;
}

/** The files of `--ref`, read once before a run starts. Refuses (exit 2) anything but a readable image of 1 byte to 10 MiB. */
export function readReferences(cwd: string, files: readonly string[]): Reference[] {
  return files.map((file) => {
    const path = resolve(cwd, file);
    const refuse = (problem: string) =>
      refused({
        code: 'reference_invalid',
        message: `The reference image ${path} ${problem}.`,
        where: '--ref',
        next: 'Pass PNG, JPEG or WebP files of at most 10 MiB.',
      });
    const stats = statSync(path, { throwIfNoEntry: false });
    if (stats?.isFile() !== true) throw refuse('does not exist or is not a file');
    if (!EXTENSIONS.has(extname(path).toLowerCase())) throw refuse('is not a PNG, JPEG or WebP file');
    if (stats.size === 0 || stats.size > MAX_BYTES) throw refuse(`is ${stats.size} bytes`);
    try {
      return { name: basename(path), bytes: readFileSync(path) };
    } catch {
      throw refuse('cannot be read');
    }
  });
}

/** Copies the references into the run folder and returns where they are. The number keeps equal names apart. */
export function copyReferences(dir: string, references: readonly Reference[]): string[] {
  return references.map(({ name, bytes }, index) => {
    const path = join(dir, `${index + 1}-${name}`);
    writeSecureFile(path, bytes);
    return path;
  });
}
