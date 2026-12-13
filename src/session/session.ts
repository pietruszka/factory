// The event-log writer and reader for one command, not the builder CLI session (latestBuilderSession, cli_session_id).

import { existsSync } from 'node:fs';

import { openEventLog, openEventLogReadOnly, type EventLog, type EventLogReadOnly, type RunInput } from '../event-log/open.js';
import type { Deps } from '../platform/deps.js';
import { refused, type FactoryError } from '../platform/errors.js';
import { resolveFactoryPaths } from '../platform/paths.js';
import type { RunStateContext } from '../run-state/context.js';
import { startRun as startRunRow, type StartRunOptions } from '../run-state/start.js';
import { findBoundRun, runById, type Run } from './run.js';

export type { Run };

export interface Session {
  readonly env: NodeJS.ProcessEnv;
  readonly deps: Deps;
  readonly log: EventLog;
  readonly reader: EventLogReadOnly;
  close(): void;
  getRun(runId: string): Run;
  findRun(target: { repo: string; ticket: string; which: 'open' | 'latest' }): Run | undefined;
  startRun(input: Omit<RunInput, 'status'>, options?: StartRunOptions): Run;
}

export interface OpenSessionOptions {
  env: NodeJS.ProcessEnv;
  deps: Deps;
  factoryVersion?: string;
  /** Set only to create a missing file. Omitted: a missing file returns undefined and creates nothing. */
  create?: true;
}

export interface WithRunOptions {
  env: NodeJS.ProcessEnv;
  deps: Deps;
  factoryVersion?: string;
  repo: string;
  ticket: string;
  which: 'open' | 'latest';
  /** 'any' is outcome's "There is no run". Every other command is 'running-or-stopped'. */
  lead: 'running-or-stopped' | 'any';
  /** The word in "Nothing was ${did}." */
  did: string;
  where: string;
  next: string;
}

/** Builds the one run_not_found. resumeRun calls this on its own lookup. */
export function notFound(options: Pick<WithRunOptions, 'lead' | 'repo' | 'ticket' | 'did' | 'where' | 'next'>): FactoryError {
  const head =
    options.lead === 'any'
      ? `There is no run for ${options.ticket} in ${options.repo}.`
      : `There is no running or stopped run for ${options.ticket} in ${options.repo}.`;
  return refused({
    code: 'run_not_found',
    message: `${head} Nothing was ${options.did}.`,
    where: options.where,
    next: options.next,
  });
}

function createSession(
  env: NodeJS.ProcessEnv,
  deps: Deps,
  log: EventLog,
  reader: EventLogReadOnly,
  close: () => void,
): Session {
  const context: RunStateContext = { env, deps, log, reader };
  return {
    env,
    deps,
    log,
    reader,
    close,
    getRun(runId) {
      return runById(context, runId);
    },
    findRun(target) {
      return findBoundRun(context, target);
    },
    startRun(input, options) {
      const { run_id: runId } = startRunRow(context, input, options);
      return runById(context, runId);
    },
  };
}

/** Opens the writer, then the reader. A missing file returns undefined unless create is set, and creates nothing. */
export function openSession(options: OpenSessionOptions & { create: true }): Session;
export function openSession(options: OpenSessionOptions): Session | undefined;
export function openSession(options: OpenSessionOptions): Session | undefined {
  const { dbPath } = resolveFactoryPaths(options.env);
  if (!existsSync(dbPath) && options.create !== true) return undefined;
  const log = openEventLog({ env: options.env, deps: options.deps, factoryVersion: options.factoryVersion });
  let reader: EventLogReadOnly;
  try {
    reader = openEventLogReadOnly({ env: options.env });
  } catch (error) {
    log.close();
    throw error;
  }
  return createSession(options.env, options.deps, log, reader, () => {
    log.close();
    reader.close();
  });
}

/** Wraps a context this function did not open. close() does not close log or reader. */
export function sessionOf(context: RunStateContext): Session {
  return createSession(context.env, context.deps, context.log, context.reader, () => {
    // The caller opened the log and the reader.
  });
}

export function withRun<T>(options: WithRunOptions, body: (run: Run, session: Session) => Promise<T>): Promise<T>;
export function withRun<T>(options: WithRunOptions, body: (run: Run, session: Session) => T): T;
export function withRun<T>(options: WithRunOptions, body: (run: Run, session: Session) => T | Promise<T>): T | Promise<T> {
  const session = openSession({ env: options.env, deps: options.deps, factoryVersion: options.factoryVersion });
  if (session === undefined) throw notFound(options);
  let pending = false;
  try {
    const run = session.findRun({ repo: options.repo, ticket: options.ticket, which: options.which });
    if (run === undefined) throw notFound(options);
    const result = body(run, session);
    if (result instanceof Promise) {
      pending = true;
      return result.finally(() => {
        session.close();
      });
    }
    return result;
  } finally {
    if (!pending) session.close();
  }
}
