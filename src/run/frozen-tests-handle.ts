import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { EVENT_PAYLOAD_SCHEMAS } from '../event-log/payloads.js';
import { refused } from '../platform/errors.js';
import { testFile, type AcCheck } from '../plan/contract.js';
import { writeSecureFile } from '../run-folder/files.js';
import { openRunFolder } from '../run-folder/folder.js';
import type { Run } from '../session/run.js';

export interface HashedFile {
  path: string;
  sha256: string;
  kind?: 'repro' | undefined;
}

export interface FrozenTests {
  isFrozen(): boolean;
  paths(): readonly string[];
  hashes(): readonly HashedFile[];
  /** Adds the mapped files that are not in the record yet. A recorded file keeps its hash. */
  freeze(worktree: string, checks: readonly AcCheck[]): readonly string[];
  /** Adds the reproduction test as `kind: repro`. */
  freezeRepro(worktree: string, path: string): void;
  /** Forgets the files that `checks` map, so the next `freeze` hashes them again. The reproduction test keeps its hash. */
  thaw(checks: readonly AcCheck[]): void;
  /** The file frozen as `kind: repro`, if any. */
  reproPath(): string | undefined;
  presentHashes(worktree: string, paths: readonly string[]): readonly HashedFile[];
}

function invalidRecord(ticket: string): never {
  throw refused({
    code: 'frozen_record_invalid',
    message: `The frozen-tests record for ${ticket} cannot be read.`,
    where: 'frozen-tests.json',
    next: 'The record is not valid. Inspect the run folder.',
    nextCommand: `factory status ${ticket}`,
  });
}

function mappedPaths(checks: readonly AcCheck[]): string[] {
  const paths: string[] = [];
  for (const check of checks) {
    const path = testFile(check);
    if (path === undefined || paths.includes(path)) continue;
    paths.push(path);
  }
  return paths;
}

function hashFile(worktree: string, path: string): HashedFile {
  return { path, sha256: createHash('sha256').update(readFileSync(join(worktree, path))).digest('hex') };
}

/** One run's frozen-tests record. Resume of this run reuses the file when `isFrozen()` is true. */
export function openFrozenTests(run: Run): FrozenTests {
  const recordPath = (): string => openRunFolder(run.context.env, { repo: run.repo, ticket: run.ticket }).run(run.runId).frozenTests.path;

  const isFrozen = (): boolean =>
    run.context.reader.query(
      `SELECT 1 AS ok FROM events WHERE run_id = ? AND type = 'frozen_tests' LIMIT 1`,
      run.runId,
    ).length > 0;

  const hashes = (): readonly HashedFile[] => {
    if (!isFrozen()) return [];
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(recordPath(), 'utf8'));
    } catch {
      return invalidRecord(run.ticket);
    }
    const result = EVENT_PAYLOAD_SCHEMAS.frozen_tests.safeParse(parsed);
    if (!result.success) return invalidRecord(run.ticket);
    return result.data.files;
  };

  const save = (files: readonly HashedFile[]): void => {
    const opened = openRunFolder(run.context.env, { repo: run.repo, ticket: run.ticket }).run(run.runId);
    opened.require();
    writeSecureFile(opened.frozenTests.path, `${JSON.stringify({ files }, null, 2)}\n`);
    run.context.log.appendEvent({ run_id: run.runId, type: 'frozen_tests', status: 'ok', payload: { files } });
  };

  const add = (files: readonly HashedFile[]): void => {
    const known = hashes();
    const added = files.filter((file) => !known.some((entry) => entry.path === file.path));
    if (isFrozen() && added.length === 0) return;
    save([...known, ...added]);
  };

  return {
    isFrozen,
    hashes,
    paths() {
      return hashes().map((file) => file.path);
    },
    freeze(worktree, checks) {
      const known = hashes().map((file) => file.path);
      add(mappedPaths(checks).filter((path) => !known.includes(path)).map((path) => hashFile(worktree, path)));
      return hashes().map((file) => file.path);
    },
    freezeRepro(worktree, path) {
      add([{ ...hashFile(worktree, path), kind: 'repro' }]);
    },
    thaw(checks) {
      const known = hashes();
      const mapped = mappedPaths(checks);
      const kept = known.filter((file) => file.kind === 'repro' || !mapped.includes(file.path));
      if (kept.length < known.length) save(kept);
    },
    reproPath() {
      return hashes().find((file) => file.kind === 'repro')?.path;
    },
    presentHashes(worktree, paths) {
      const files: HashedFile[] = [];
      for (const path of paths) {
        try {
          const full = join(worktree, path);
          if (!lstatSync(full).isFile()) continue;
          files.push(hashFile(worktree, path));
        } catch {
          continue;
        }
      }
      return files;
    },
  };
}
