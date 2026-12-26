import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { basename, resolve } from 'node:path';

import { refused } from '../platform/errors.js';

const MAX_BYTES = 1024 * 1024;
/** A control character in the name would break the line of the prompt that names it. */
const ACCEPTED_NAME = /^[^\p{Cc}]+\.(?:har|json|log|txt|yaml)$/iu;

/** The file of `--evidence`, read once, before anything else happens. */
export interface EvidenceInput {
  name: string;
  /** Absolute. `factory run` reads it again to see a change. */
  path: string;
  /** Not redacted. */
  text: string;
  /** Of the file as given, before redaction. */
  sha256: string;
}

export const sha256Of = (content: string | Buffer): string => createHash('sha256').update(content).digest('hex');

/** Reads the `--evidence` file, or refuses it (exit 2): no such file, another type, or more than 1 MiB. */
export function readEvidenceInput(cwd: string, file: string): EvidenceInput {
  const path = resolve(cwd, file);
  const name = basename(path);
  const next = 'Pass one .har, .json, .log, .txt or .yaml file of at most 1 MiB.';
  const refuse = (code: string, message: string) => refused({ code, message, where: '--evidence', next });
  const stats = statSync(path, { throwIfNoEntry: false });
  if (stats?.isFile() !== true) throw refuse('evidence_missing', `The evidence file ${path} does not exist or is not a file.`);
  if (!ACCEPTED_NAME.test(name)) throw refuse('evidence_type', `The evidence file ${name} is not an accepted type.`);
  if (stats.size > MAX_BYTES) throw refuse('evidence_too_large', `The evidence file ${name} is ${stats.size} bytes. The limit is ${MAX_BYTES}.`);
  const bytes = readFileSync(path);
  return { name, path, text: bytes.toString('utf8'), sha256: sha256Of(bytes) };
}
