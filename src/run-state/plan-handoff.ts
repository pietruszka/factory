import { lstatSync, readFileSync, readlinkSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';

interface PlanPathOptions {
  path: string;
}

type PlanFileSnapshot =
  | { kind: 'absent' }
  | { kind: 'file'; bytes: Buffer }
  | { kind: 'link'; target: string };

type PlanFileRead = { kind: 'absent' } | { kind: 'file'; bytes: Buffer } | { kind: 'link' };

interface RestorePlanFileOptions {
  path: string;
  snapshot: PlanFileSnapshot;
}

function isEnoent(error: NodeJS.ErrnoException): boolean {
  return error.code === 'ENOENT';
}

/** Absent, a symlink (the link text only), or the file bytes. `lstat` so a symlink is not followed. */
export function snapshotPlanFile({ path }: PlanPathOptions): PlanFileSnapshot {
  try {
    const stats = lstatSync(path);
    if (stats.isSymbolicLink()) return { kind: 'link', target: readlinkSync(path) };
    return { kind: 'file', bytes: readFileSync(path) };
  } catch (error) {
    if (error instanceof Error && isEnoent(error)) return { kind: 'absent' };
    throw error;
  }
}

/** One post-step read. A symlink returns no bytes and no target. */
export function readPlanFile(options: PlanPathOptions): PlanFileRead {
  const snapshot = snapshotPlanFile(options);
  if (snapshot.kind === 'link') return { kind: 'link' };
  return snapshot;
}

function unlinkFileOrLink(path: string): void {
  try {
    const stats = lstatSync(path);
    if (stats.isSymbolicLink() || stats.isFile()) unlinkSync(path);
  } catch (error) {
    if (error instanceof Error && isEnoent(error)) return;
    throw error;
  }
}

/**
 * Puts `path` back to `snapshot`. Absent unlinks a file or a symlink and does not touch the target.
 * shortcut: mode and mtime are not restored, upgrade if a comparison needs them.
 */
export function restorePlanFile({ path, snapshot }: RestorePlanFileOptions): void {
  if (snapshot.kind === 'link') {
    unlinkFileOrLink(path);
    symlinkSync(snapshot.target, path);
    return;
  }
  if (snapshot.kind === 'absent') {
    unlinkFileOrLink(path);
    return;
  }
  try {
    if (lstatSync(path).isSymbolicLink()) unlinkSync(path);
  } catch (error) {
    if (!(error instanceof Error && isEnoent(error))) throw error;
  }
  writeFileSync(path, snapshot.bytes);
}
