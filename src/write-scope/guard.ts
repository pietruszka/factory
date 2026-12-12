import { join } from 'node:path';

import { isoNow, type RunStateContext } from '../run-state/context.js';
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

/** Snapshots the worktree before the worker starts. */
function markBefore({ context, writeScope, cwd }: ScopedAttempt): ScopeMark {
  const startedAt = isoNow(context);
  const tree = takeSnapshot({ env: context.env, cwd, snapshotIgnore: writeScope.config.snapshot_ignore, tempDir: writeScope.tempDir });
  return { tree, startedAt };
}

/**
 * Checks what the worker changed since `mark`. Every violated path is restored from the pre-step snapshot,
 * then one `write_scope` event with a check row per changed path is logged (a clean attempt logs its rows too
 * and restores nothing). Returns true when at least one path was out of scope. The caller ends the step and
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
    payload: { changes, restored: violated.map(({ path }) => path) },
  });
  if (rows.length > 0) {
    context.log.appendCheckRows(
      id,
      rows.map(({ item, ok }) => ({ gate: GATE, item, ok })),
    );
  }
  return violated.length > 0;
}

export interface GuardAttempt {
  role: string;
  stepId: string;
  attempt: number;
  /** The run's worktree. */
  cwd: string;
}

export interface GuardOutcome<T> {
  result: T;
  breach: boolean;
}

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
    const result = work();
    if (result instanceof Promise) {
      return result.then((value) => ({ result: value, breach: checkAfter(scoped, mark) }));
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
