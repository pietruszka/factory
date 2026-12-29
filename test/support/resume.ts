import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { ResumeCommandOptions } from '../../src/cli/resume.js';
import { renderModelsSectionYaml } from '../../src/config/models.js';
import { transition } from '../../src/run-state/transition.js';
import { createWorktree } from '../../src/worktree/create.js';
import { runCapture, type CliRun } from './cli-harness.js';
import {
  injectApproval,
  PHASE_ORDER,
  PHASE_ORDER_E,
  PHASE_ORDER_F,
  putFile,
  type InstrumentedRuntime,
  type RunStateFixture,
} from './run-state.js';
import { fakeResumeCommand } from './resume-command.js';
import { git, gitSucceeds } from './work-repo.js';

// `ready.txt` and `latch.txt` are what the `latch` fake worker leaves in the worktree.
const PLAN =
  '---\nallowed_paths:\n  - src/**\n  - operator.txt\n  - ready.txt\n  - latch.txt\ndeny_paths: []\nac_checks:\n  - ac: 1\n    manual: "checked by hand"\nopen_questions: []\n---\n\n# Plan\n\nExample plan.\n';
const TICKET = `${JSON.stringify({
  ticket: {
    key: 'FE-123',
    summary: 'Example summary',
    description: 'Example description.',
    acceptanceCriteria: 'Given a run folder, intake writes ticket.json.',
    status: 'To Do',
    labels: ['flow-a'],
  },
  hash: { algorithm: 'sha256', digest: '681db3c98a256778211c5b3f18336dfc4f182b05ebd573df3040f4282a1a2ac5' },
})}\n`;

/** A seeded step checkpoint of `run-1`. */
interface SeededStep {
  step: string;
  attempt?: number;
  status: 'done' | 'failed' | 'running';
  sessionId?: string;
}

export interface StoppedRunOptions {
  /** The phase the run was in when it stopped. */
  left: (typeof PHASE_ORDER)[number] | (typeof PHASE_ORDER_E)[number] | (typeof PHASE_ORDER_F)[number];
  /** The status it stopped in. `undefined` leaves it in the phase, as a crashed orchestrator does. */
  stop?: 'killed' | 'interrupted' | 'budget' | 'timeout' | 'needs_human' | 'cost_missing' | 'passed' | 'refused' | 'breach';
  steps?: readonly SeededStep[];
}

/**
 * Puts `run-1` where a stopped run is: a real linked worktree in the temp cache, the run moved through the
 * phases with `transition` up to `left` (so the stop event records the phase it left), the given step
 * checkpoints, an approved plan, and then the stop status. Nothing here is code under test except `transition`.
 */
export function stoppedRun(state: RunStateFixture, options: StoppedRunOptions): void {
  createWorktree(state.fx.options());
  const order = state.run.flow === 'E' ? PHASE_ORDER_E : state.run.flow === 'F' ? PHASE_ORDER_F : PHASE_ORDER;
  for (const phase of order) {
    transition(state.context, 'run-1', phase);
    if (phase === options.left) break;
  }
  const folder = join(state.runFolder, 'runs', 'run-1');
  putFile(folder, 'plan.md', PLAN);
  putFile(folder, 'context/pack.json', '{"criteria":[{"ac":1,"text":"Example criteria"}],"protected_globs":[]}\n');
  putFile(folder, 'ticket.json', TICKET);
  injectApproval(state);
  for (const seeded of options.steps ?? []) {
    type SeededCheckpoint = {
      run_id: string;
      step: string;
      attempt: number;
      role: string;
      model: string;
      status: SeededStep['status'];
      exit_reason?: 'killed';
      cli_session_id?: string;
    };
    const checkpoint: SeededCheckpoint = {
      run_id: 'run-1',
      step: seeded.step,
      attempt: seeded.attempt ?? 1,
      role: 'builder',
      model: 'example-model',
      status: seeded.status,
    };
    if (seeded.status === 'failed') checkpoint.exit_reason = 'killed';
    if (seeded.sessionId !== undefined) checkpoint.cli_session_id = seeded.sessionId;
    state.fx.log.upsertStep(checkpoint);
  }
  if (options.stop !== undefined) {
    if (options.stop === 'passed' || options.stop === 'refused' || options.stop === 'breach') {
      // Final statuses are arranged directly: `transition` would refuse `passed` without a report.
      state.arrange(options.stop);
    } else {
      transition(state.context, 'run-1', options.stop);
    }
  }
}

/** Records a dollar figure for one attempt, as a finished step with a reported cost does. */
export function seedCost(state: RunStateFixture, step: string, attempt: number, costUsd: number): void {
  state.fx.log.appendEvent({
    run_id: 'run-1',
    type: 'usage',
    step,
    attempt,
    cost_usd: costUsd,
    usage_source: 'reported',
  });
}

/** Points HOME and FACTORY_HOME at the fixture's temp folder, for the in-process CLI. Restore them in afterEach. */
export function pointEnvAt(state: RunStateFixture): void {
  process.env.HOME = state.fx.sb.tmp;
  process.env.FACTORY_HOME = state.fx.sb.home;
}

/** What a draft pull request needs beside the run: model roles, a git identity in the temp home, and a fake origin. */
export function readyForPr(state: RunStateFixture): void {
  const config = join(state.fx.sb.home, 'config.yaml');
  if (!readFileSync(config, 'utf8').includes('\nmodels:')) appendFileSync(config, `\n${renderModelsSectionYaml()}\n`);
  writeFileSync(join(state.fx.sb.tmp, '.gitconfig'), '[user]\n\tname = example-dev\n\temail = dev@example.test\n');
  if (!gitSucceeds(state.fx.repo.path, 'remote', 'get-url', 'origin')) {
    git(state.fx.repo.path, 'remote', 'add', 'origin', 'https://example.invalid/example-org/example-frontend.git');
  }
}

/** `factory resume ...` from inside the disposable example-frontend checkout. The reviewer approves; `worker` plays every other step. */
export function resumeCli(
  state: RunStateFixture,
  args: string[],
  worker: InstrumentedRuntime,
  options: ResumeCommandOptions = {},
): Promise<CliRun> {
  readyForPr(state);
  const command = fakeResumeCommand({
    ...options,
    deps: state.fx.deps,
    worker: worker.runtime,
    reviewer: state.scenarioRuntime('review-approve').runtime,
  });
  return runCapture(['resume', ...args], { cwd: state.fx.repo.path, commands: { resume: command } });
}

/** `factory resume ...` through the command as `defaultCommands` registers it. Only for runs that are refused. */
export const resumeCliDefault = (args: string[], cwd: string): Promise<CliRun> => runCapture(['resume', ...args], { cwd });

/** Commits one file in a disposable worktree with an obviously fake identity. Returns the new HEAD. */
export function commitInWorktree(worktree: string, file: string, content: string): string {
  const env = {
    PATH: process.env.PATH ?? '',
    HOME: process.env.HOME ?? '',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Test User',
    GIT_AUTHOR_EMAIL: 'test@example.com',
    GIT_COMMITTER_NAME: 'Test User',
    GIT_COMMITTER_EMAIL: 'test@example.com',
  };
  const run = (...args: string[]): string =>
    execFileSync('git', args, { cwd: worktree, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  writeFileSync(join(worktree, file), content);
  run('add', file);
  run('commit', '-q', '-m', 'operator change');
  return run('rev-parse', 'HEAD');
}

/** HEAD of a worktree. */
export const headOf = (worktree: string): string =>
  execFileSync('git', ['rev-parse', 'HEAD'], { cwd: worktree, encoding: 'utf8' }).trim();

export const capOf = (state: RunStateFixture): number | null => {
  const value = state.rows("SELECT cap_usd_effective AS cap FROM runs WHERE run_id = 'run-1'")[0]?.cap;
  return value === null || value === undefined ? null : Number(value);
};

export const baseCommitOf = (state: RunStateFixture): string =>
  String(state.rows("SELECT base_commit FROM runs WHERE run_id = 'run-1'")[0]?.base_commit);

/** The `to` of every `run_status` event of `run-1`, oldest first. */
export const statusTrail = (state: RunStateFixture): string[] =>
  state
    .rows("SELECT status FROM events WHERE run_id = 'run-1' AND type = 'run_status' ORDER BY id")
    .map((row) => String(row.status));

/** Ids of the steps a fake worker was asked to start, in order. */
export const startedSteps = (worker: InstrumentedRuntime): string[] => worker.requests.map((request) => request.stepId);
