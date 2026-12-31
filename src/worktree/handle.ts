import { existsSync } from 'node:fs';

import type { Config } from '../config/schema.js';
import type { EventLog, EventLogReadOnly } from '../event-log/open.js';
import { readPresentPayload } from '../event-log/payloads.js';
import type { Deps } from '../platform/deps.js';
import { refused } from '../platform/errors.js';
import { createWorktree, type CreatedWorktree, type WorktreeMode } from './create.js';
import { worktreeChangedPaths, worktreeDiff, worktreeTree } from './diff.js';
import { NO_DS_STORE, runGit, worktreeOriginUrl } from './git.js';
import { installWorktree, type CommandRunner } from './install.js';
import { worktreePath } from './path.js';
import { recordedWorktree, requireRecordedWorktree } from './recorded.js';
import { removeWorktree } from './remove.js';

export interface WorktreeCtx {
  env: NodeJS.ProcessEnv;
  deps: Deps;
  log: EventLog;
  reader: EventLogReadOnly;
  /** When set, create and install use it and do not call loadConfig. */
  config?: Config;
}

export interface Worktree {
  /** Computed path, recorded event path, or the path passed to openWorktreeAt. */
  readonly path: string;
  create(input: {
    repoPath: string;
    baseCommit: string;
    allowedPaths?: readonly string[];
    mode?: WorktreeMode;
  }): CreatedWorktree;
  install(input: { repoPath: string; run: CommandRunner }): Promise<void>;
  diff(input: { baseCommit: string; tempDir: string }): string;
  changedPaths(input: { baseCommit: string; tempDir: string }): string[];
  /** The git tree that a commit of everything would have now. `changedPaths` takes it as `baseCommit`. */
  tree(input: { tempDir: string }): string;
  /** rev-parse HEAD. Throws worktree_missing when the folder is gone. */
  head(ticket: string): string;
  /** The commit the worktree was created from. Not `runs.base_commit`: a resume moves that to HEAD. */
  startCommit(): string | undefined;
  /** The origin URL. Undefined when git fails or the value is empty. */
  originUrl(): string | undefined;
  /**
   * git add -A, then git commit -m message. Does not transition the run. With nothing left to commit it is ok when
   * the worktree already has a commit of its own. With `onto`, every commit since that one is folded into this one.
   */
  commitAll(message: string, onto?: string): { ok: true } | { ok: false; step: 'add' | 'commit'; stderr: string };
  remove(input: { repoPath: string }): void;
}

interface BoundIds {
  repo: string;
  ticket: string;
  runId: string;
}

function bind(ctx: WorktreeCtx, ids: BoundIds, path: string): Worktree {
  const { env, deps, log, reader, config } = ctx;
  const { repo, ticket, runId } = ids;
  const startCommit = (): string | undefined => {
    const made = reader.query("SELECT payload_json FROM events WHERE run_id = ? AND type = 'worktree_created' ORDER BY id DESC LIMIT 1", runId)[0];
    return readPresentPayload(made, 'worktree_created')?.base_commit;
  };
  return {
    path,
    create(input) {
      return createWorktree({
        env,
        deps,
        log,
        reader,
        runId,
        repo,
        ticket,
        repoPath: input.repoPath,
        baseCommit: input.baseCommit,
        allowedPaths: input.allowedPaths,
        mode: input.mode,
        config,
      });
    },
    install(input) {
      return installWorktree({ env, deps, log, reader, runId, repoPath: input.repoPath, path, run: input.run, config });
    },
    diff(input) {
      return worktreeDiff({ env, worktree: path, baseCommit: input.baseCommit, tempDir: input.tempDir });
    },
    changedPaths(input) {
      return worktreeChangedPaths({ env, worktree: path, baseCommit: input.baseCommit, tempDir: input.tempDir });
    },
    tree(input) {
      return worktreeTree({ env, worktree: path, tempDir: input.tempDir });
    },
    head(ticketForHead) {
      const head = existsSync(path) ? runGit(env, path, ['rev-parse', 'HEAD'], { profile: 'user' }) : undefined;
      if (!head?.ok || head.stdout === '') {
        throw refused({
          code: 'worktree_missing',
          message: `The worktree ${path} of ${ticketForHead} is missing or is not a git checkout, and resume does not create one.`,
          where: path,
          next: 'Restore the worktree, or start a new run for the ticket.',
        });
      }
      return head.stdout;
    },
    startCommit,
    originUrl() {
      return worktreeOriginUrl(env, path);
    },
    commitAll(message, onto) {
      if (onto !== undefined) {
        const reset = runGit(env, path, ['reset', '--soft', onto], { profile: 'user' });
        if (!reset.ok) return { ok: false, step: 'commit', stderr: reset.stderr };
      }
      const added = runGit(env, path, ['add', '-A', '--', '.', NO_DS_STORE], { profile: 'user' });
      if (!added.ok) return { ok: false, step: 'add', stderr: added.stderr };
      const clean = runGit(env, path, ['diff', '--cached', '--quiet'], { profile: 'user' }).ok;
      const base = startCommit();
      if (onto === undefined && clean && base !== undefined && runGit(env, path, ['rev-parse', 'HEAD'], { profile: 'user' }).stdout !== base) return { ok: true };
      const committed = runGit(env, path, ['commit', '-m', message], { profile: 'user' });
      if (!committed.ok) return { ok: false, step: 'commit', stderr: committed.stderr };
      return { ok: true };
    },
    remove(input) {
      removeWorktree({ env, deps, log, runId, repoPath: input.repoPath, path });
    },
  };
}

/** The worktree `<worktreesRoot>/<repo>/<ticket>/<runId>` will use. Creates nothing. */
export function openWorktree(ctx: WorktreeCtx & { config: Config }, ids: { repo: string; ticket: string; runId: string }): Worktree {
  return bind(ctx, ids, worktreePath(ctx.env, ids.repo, ids.ticket, ids.runId));
}

/** The run's recorded worktree, or undefined when none is recorded. */
export function openRecordedWorktree(ctx: WorktreeCtx, runId: string): Worktree | undefined {
  const path = recordedWorktree(ctx.reader, runId);
  if (path === undefined) return undefined;
  // shortcut: create on this handle records empty repo and ticket, upgrade when a caller creates from a recorded path
  return bind(ctx, { repo: '', ticket: '', runId }, path);
}

/** The recorded worktree, or `worktree_missing` with the same message as `requireRecordedWorktree`. */
export function requireWorktree(ctx: WorktreeCtx, runId: string, ticket: string): Worktree {
  const opened = openRecordedWorktree(ctx, runId);
  if (opened !== undefined) return opened;
  requireRecordedWorktree(ctx.reader, runId, ticket);
  throw new Error('requireRecordedWorktree returns a path or throws');
}

/** A handle for a path the caller already holds. Does not recompute or re-read the event. */
export function openWorktreeAt(ctx: WorktreeCtx & { runId: string }, path: string): Worktree {
  // shortcut: create on this handle records empty repo and ticket, upgrade when a caller creates from a path it already holds
  return bind(ctx, { repo: '', ticket: '', runId: ctx.runId }, path);
}
