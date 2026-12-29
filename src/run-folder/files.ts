import { chmodSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export const DIR_MODE = 0o700;
export const FILE_MODE = 0o600;

/** Writes `content` to `path` and sets mode 0600, also when the file already existed. */
export function writeSecureFile(path: string, content: string | Buffer): void {
  mkdirSync(dirname(path), { recursive: true, mode: DIR_MODE });
  writeFileSync(path, content, { mode: FILE_MODE });
  chmodSync(path, FILE_MODE);
}

/** `writeSecureFile`, except that a crash leaves the old file or the new one, never half of one. */
export function replaceSecureFile(path: string, content: string): void {
  writeSecureFile(`${path}.tmp`, content);
  renameSync(`${path}.tmp`, path);
}
