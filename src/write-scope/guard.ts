import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

import { MODEL_ROLES } from '../config/models.js';
import { refused } from '../platform/errors.js';
import { writeSecureFile } from '../run-folder/files.js';
import { openRunFolder } from '../run-folder/folder.js';
import { isoNow, readRun, type RunStateContext } from '../run-state/context.js';
import { evaluateChanges } from './evaluate.js';
import { restorePaths } from './restore.js';
import { diffSnapshots, takeSnapshot } from './snapshot.js';
import type { WriteScopeOptions } from './types.js';

const WRITE_SCOPE_EVENT = 'write_scope';
const GATE = 'write_scope';

/** One worker attempt that is checked: where it runs and who it is. */
interface ScopedAttempt {
  context: RunStateContext;
  runId: string;
  writeScope: WriteScopeOptions;
  /** The run's worktree. */
  cwd: string;
  role: string;
  stepId: string;
  attempt: number;
}

/** The state before the attempt: the snapshot tree and the clock time it was taken. */
interface ScopeMark {
  tree: string;
  startedAt: string;
}

const paths = z.array(z.string());

/** An attempt whose check has not run yet. It holds the settings of that attempt: they differ per step and from today's config. */
const pendingSchema = z.strictObject({
  step: z.string().min(1),
  attempt: z.number().int().min(1),
  role: z.string().min(1),
  tree: z.string().min(1),
  started_at: z.string().min(1),
  temp_dir: z.string().min(1),
  config: z.strictObject({
    protected_globs: paths,
    role_write_globs: z.partialRecord(z.enum(MODEL_ROLES), paths),
    snapshot_ignore: paths,
    unprotected_paths: paths.readonly().optional(),
  }),
});

function pendingPath(context: RunStateContext, runId: string): string {
  return openRunFolder(context.env, readRun(context, runId)).run(runId).writeScope.path;
}

/** Snapshots the worktree before the worker starts, and saves the snapshot so a resume can check an attempt that never ended. */
function markBefore({ context, runId, writeScope, cwd, role, stepId, attempt }: ScopedAttempt): ScopeMark {
  const startedAt = isoNow(context);
  const { config, tempDir } = writeScope;
  const tree = takeSnapshot({ env: context.env, cwd, snapshotIgnore: config.snapshot_ignore, tempDir });
  const pending: z.input<typeof pendingSchema> = { step: stepId, attempt, role, tree, started_at: startedAt, temp_dir: tempDir, config };
  const path = pendingPath(context, runId);
  writeSecureFile(`${path}.tmp`, `${JSON.stringify(pending, null, 2)}\n`);
  renameSync(`${path}.tmp`, path);
  return { tree, startedAt };
}

/**
 * Checks what the worker changed since `mark`. Every violated path is restored from the pre-step snapshot,
 * then one `write_scope` event with a check row per changed path is logged (a clean attempt logs its rows too
 * and restores nothing). The saved snapshot is dropped last. Returns true when at least one path was out of scope. The caller ends the step and
 * moves the run to `breach`.
 */
function checkAfter(scoped: ScopedAttempt, mark: ScopeMark): boolean {
  const { context, runId, writeScope, cwd, role, stepId, attempt } = scoped;
  const { env } = context;
  const after = takeSnapshot({ env, cwd, snapshotIgnore: writeScope.config.snapshot_ignore, tempDir: writeScope.tempDir });
  const changes = diffSnapshots({ env, cwd, before: mark.tree, after });
  const rows = evaluateChanges(role, writeScope.config, changes);
  const violated = changes.filter((_, index) => rows[index]?.ok === false);
  if (violated.length > 0) {
    restorePaths({ env, cwd, tree: mark.tree, changes: violated, tempDir: writeScope.tempDir });
  }
  const { id } = context.log.appendEvent({
    run_id: runId,
    type: WRITE_SCOPE_EVENT,
    step: stepId,
    attempt,
    role,
    started_at: mark.startedAt,
    ended_at: isoNow(context),
    status: violated.length > 0 ? 'breach' : 'ok',
    payload: { changes, restored: violated.map(({ path }) => path), ...(violated.length > 0 && { rejected_tree: after }) },
  });
  if (rows.length > 0) {
    context.log.appendCheckRows(
      id,
      rows.map(({ item, ok }) => ({ gate: GATE, item, ok })),
    );
  }
  rmSync(pendingPath(context, runId), { force: true });
  return violated.length > 0;
}

/**
 * Checks the attempt that a dead factory process left unchecked, as `guard` would have. Does nothing when every attempt
 * was checked. Call it after the run's processes are stopped. A damaged record or a lost snapshot throws: the
 * attempt then stays unchecked, so the run must not go on.
 */
export function checkInterrupted(context: RunStateContext, runId: string, cwd: string): void {
  const path = pendingPath(context, runId);
  if (!existsSync(path)) return;
  let pending: z.output<typeof pendingSchema>;
  try {
    pending = pendingSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
  } catch {
    const { ticket } = readRun(context, runId);
    throw refused({
      code: 'write_scope_record_invalid',
      message: `The record of the step that was interrupted in run ${runId} of ${ticket} cannot be read, so its edits cannot be checked. Nothing was started.`,
      where: path,
      next: `Abandon the run with factory abandon ${ticket}, then start a new one.`,
      nextCommand: `factory abandon ${ticket}`,
    });
  }
  const { step, attempt, role, tree, started_at: startedAt, temp_dir: tempDir, config } = pending;
  mkdirSync(tempDir, { recursive: true });
  checkAfter({ context, runId, writeScope: { config, tempDir }, cwd, role, stepId: step, attempt }, { tree, startedAt });
}

export interface GuardAttempt {
  role: string;
  stepId: string;
  attempt: number;
  /** The run's worktree. */
  cwd: string;
}

/** `error` is what the work threw. Without a breach the guard throws it again. */
export type GuardOutcome<T> = { result: T; breach: boolean } | { error: Error; breach: true };

export interface WriteScope {
  tempFile(name: string): string;
  guard<T>(attempt: GuardAttempt, work: () => Promise<T>): Promise<GuardOutcome<T>>;
  guard<T>(attempt: GuardAttempt, work: () => T): GuardOutcome<T>;
}

/** One write-scope handle for a run. The temp folder is the one `options` already holds. */
export function openWriteScope(bound: { context: RunStateContext; runId: string }, options: WriteScopeOptions): WriteScope {
  const { context, runId } = bound;
  function guard<T>(attempt: GuardAttempt, work: () => Promise<T>): Promise<GuardOutcome<T>>;
  function guard<T>(attempt: GuardAttempt, work: () => T): GuardOutcome<T>;
  function guard<T>(attempt: GuardAttempt, work: () => T | Promise<T>): GuardOutcome<T> | Promise<GuardOutcome<T>> {
    const scoped: ScopedAttempt = {
      context,
      runId,
      writeScope: options,
      cwd: attempt.cwd,
      role: attempt.role,
      stepId: attempt.stepId,
      attempt: attempt.attempt,
    };
    const mark = markBefore(scoped);
    const failed = (error: Error): GuardOutcome<T> => {
      if (!checkAfter(scoped, mark)) throw error;
      return { error, breach: true };
    };
    let result: T | Promise<T>;
    try {
      result = work();
    } catch (error) {
      return failed(error instanceof Error ? error : new Error(String(error)));
    }
    if (result instanceof Promise) {
      return result.then((value) => ({ result: value, breach: checkAfter(scoped, mark) }), failed);
    }
    return { result, breach: checkAfter(scoped, mark) };
  }
  return {
    tempFile(name) {
      // shortcut: a name that escapes tempDir is returned as-is, upgrade when a caller passes a non-literal.
      return join(options.tempDir, name);
    },
    guard,
  };
}
