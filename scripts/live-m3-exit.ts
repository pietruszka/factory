import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { parse } from 'yaml';

import { gradeM3Pass, renderM3ExitReport, type M3Evidence, type M3Pass, type PlantedDefect } from '../src/cost/m3-exit-report.js';
import { createDevHome, resolveFactoryHome } from '../src/dev/home.js';
import { assertLive, Budget } from '../src/dev/live-guard.js';
import { openEventLogReadOnly } from '../src/event-log/open.js';
import { readPayload } from '../src/event-log/payloads.js';
import { resolveFactoryPaths } from '../src/platform/paths.js';
import { runGit } from '../src/worktree/git.js';
import { gitOrThrow, isRecord, ratesOk, runFactory } from './live-m2-exit.js';

type Flow = M3Pass['flow'];

const SAMPLE = 'todo-v1';
const BUG_TICKET = 'TODO-1';
const PULL_URL = 'https://github.com/factory-sandbox/todo-app/pull/1';
const HIDDEN_TEST = 'toggle.hidden.test.tsx';
const ROLES = ['planner', 'builder', 'reviewer', 'filter'] as const;

/** A step that no rate can price stops as `cost_missing` after it was paid for, so this refuses first. */
function assertRates(home: string): void {
  const parsed: unknown = parse(readFileSync(join(home, 'config.yaml'), 'utf8'));
  const models = isRecord(parsed) && isRecord(parsed.models) ? parsed.models : {};
  for (const role of ROLES) {
    const entry = models[role];
    const model = isRecord(entry) ? String(entry.model) : 'not set';
    if (!isRecord(parsed) || !ratesOk(parsed.rate_table, model)) {
      throw new Error(`The ${role} model (${model}) has no numeric rate in the throwaway home rate_table.`);
    }
  }
}

/**
 * The URL in FACTORY_LIVE_ORIGIN, where flow E pushes. Its `main` must be the sample's `main`, so a run cannot push to
 * another repo and the draft pull request has a common history.
 */
export function liveOrigin(env: NodeJS.ProcessEnv): string {
  const origin = env.FACTORY_LIVE_ORIGIN;
  if (!origin) throw new Error('Set FACTORY_LIVE_ORIGIN to the URL of a private sandbox repo.');
  const manifest = JSON.parse(readFileSync(new URL('../test/fixtures/sandbox/todo-app.manifest.json', import.meta.url), 'utf8')) as {
    tags: { 'todo-v2': { commit: string } };
  };
  const { commit } = manifest.tags['todo-v2'];
  const main = runGit(env, resolveFactoryHome(env), ['ls-remote', origin, 'refs/heads/main'], { profile: 'user' });
  if (!main.ok) throw new Error(`git cannot read FACTORY_LIVE_ORIGIN: ${main.stderr}`);
  if (!main.stdout.startsWith(commit)) throw new Error(`main of FACTORY_LIVE_ORIGIN is not the sample's main (${commit}).`);
  return origin;
}

export interface LiveM3ExitOptions {
  env: NodeJS.ProcessEnv;
  budget: Budget;
  /** Runs before the first pass. Throws when a pass could not finish. */
  ready: () => void;
  runPass: (flow: Flow, index: number) => Promise<M3Pass>;
  stdout: (text: string) => void;
}

/**
 * Three passes of flow E, then three of flow F. A flow stops at its first failed pass, because three of three is
 * already lost. The report is printed even when the budget stops the rest. Returns the exit code.
 */
export async function liveM3Exit({ env, budget, ready, runPass, stdout }: LiveM3ExitOptions): Promise<number> {
  assertLive(env);
  assertRates(resolveFactoryHome(env));
  ready();
  const passes: M3Pass[] = [];
  try {
    for (const flow of ['E', 'F'] as const) {
      for (let index = 0; index < 3; index += 1) {
        const pass = await runPass(flow, index);
        passes.push(pass);
        budget.add(pass.spent);
        if (pass.failures.length > 0) break;
      }
    }
  } finally {
    stdout(renderM3ExitReport(passes));
  }
  return passes.length === 6 && passes.every(({ failures }) => failures.length === 0) ? 0 : 1;
}

/** `gh` and `acli` that only note their arguments, first on PATH. A review of the sample needs neither. */
function recordHostCalls(home: string, env: NodeJS.ProcessEnv): { env: NodeJS.ProcessEnv; calls: () => string[] } {
  const bin = join(home, 'bin');
  const log = join(home, 'host-calls.log');
  mkdirSync(bin);
  writeFileSync(log, '');
  for (const name of ['gh', 'acli']) {
    writeFileSync(join(bin, name), `#!/bin/sh\necho "${name} $*" >> '${log}'\nexit 1\n`, { mode: 0o755 });
  }
  return {
    env: { ...env, PATH: `${bin}${delimiter}${env.PATH ?? ''}` },
    calls: () => readFileSync(log, 'utf8').split('\n').filter((line) => line !== ''),
  };
}

export interface M3PassOptions {
  env: NodeJS.ProcessEnv;
  flow: Flow;
  index: number;
  /** Where flow E pushes its branch and opens the draft PR. The review checkout gets no remote. */
  origin: string;
  factory: typeof runFactory;
  /** Runs the hidden test in the finished worktree. True when it passes. */
  hiddenTest: (worktree: string) => boolean;
}

/** One pass in its own throwaway home under the parent home, then its grade. The private files are read only after the run. */
export async function runM3Pass({ env, flow, index, origin, factory, hiddenTest }: M3PassOptions): Promise<M3Pass> {
  const parent = resolveFactoryHome(env);
  const target = join(parent, `${flow.toLowerCase()}-${index + 1}`);
  if (existsSync(target)) throw new Error(`${target} already exists. Start with a new throwaway home.`);
  const home = createDevHome(target, env);
  copyFileSync(join(parent, 'config.yaml'), join(home, 'config.yaml'));
  const recorder = recordHostCalls(home, { ...env, FACTORY_HOME: home });
  // Flow E needs the real gh for its draft PR.
  const passEnv = flow === 'F' ? recorder.env : { ...env, FACTORY_HOME: home };
  const { dbPath, privateHome, sandboxRoot } = resolveFactoryPaths(passEnv);

  const made = await factory(['dev-init', '--sample', SAMPLE], home, passEnv);
  if (made.exitCode !== 0) throw new Error(made.stderr.trim() || `factory dev-init exited ${made.exitCode}.`);
  const checkout = join(sandboxRoot, 'todo-app');
  if (flow === 'E') gitOrThrow(passEnv, checkout, ['remote', 'add', 'origin', origin]);

  const commands = flow === 'E' ? [['plan', BUG_TICKET], ['dev-approve', BUG_TICKET], ['run', BUG_TICKET]] : [['review', PULL_URL]];
  let failed = '';
  for (const args of commands) {
    const { exitCode, stderr } = await factory([...args, '--json'], checkout, passEnv);
    if (exitCode === 0) continue;
    failed = stderr.trim() || `factory ${args[0]} exited ${exitCode}.`;
    break;
  }

  // No run row means nothing to grade, for example a preflight refusal.
  if (!existsSync(dbPath)) throw new Error(failed);
  const reader = openEventLogReadOnly({ env: passEnv });
  try {
    const row = reader.query('SELECT run_id FROM runs ORDER BY started_at DESC LIMIT 1')[0];
    if (row === undefined) throw new Error(failed);
    const runId = String(row.run_id);
    const secrets = join(privateHome, SAMPLE);
    let evidence: M3Evidence;
    if (flow === 'E') {
      const created = reader.query("SELECT payload_json FROM events WHERE run_id = ? AND type = 'worktree_created'", runId)[0];
      evidence = { flow, hiddenTest: created !== undefined && failed === '' && gradeFix(readPayload(created, 'worktree_created').path, secrets, hiddenTest) };
    } else {
      const { defects } = JSON.parse(readFileSync(join(secrets, 'planted-defects.json'), 'utf8')) as { defects: PlantedDefect[] };
      evidence = { flow, defects, outsideCalls: recorder.calls() };
    }
    return gradeM3Pass(reader, runId, evidence);
  } finally {
    reader.close();
  }
}

/** Copies the hidden test into the finished worktree, runs it and removes it again. */
function gradeFix(worktree: string, secrets: string, hiddenTest: (worktree: string) => boolean): boolean {
  const copy = join(worktree, 'src', HIDDEN_TEST);
  copyFileSync(join(secrets, HIDDEN_TEST), copy);
  try {
    return hiddenTest(worktree);
  } finally {
    rmSync(copy);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { env } = process;
  let origin = '';
  try {
    process.exitCode = await liveM3Exit({
      env,
      // The six caps together: 3 x 6 USD and 3 x 2 USD.
      budget: new Budget(Number(env.FACTORY_LIVE_BUDGET || 24)),
      ready: () => {
        origin = liveOrigin(env);
      },
      runPass: (flow, index) =>
        runM3Pass({
          env,
          flow,
          index,
          origin,
          factory: runFactory,
          hiddenTest: (cwd) => spawnSync('npx', ['vitest', 'run', `src/${HIDDEN_TEST}`], { cwd, env, stdio: 'ignore' }).status === 0,
        }),
      stdout: (text) => process.stdout.write(text),
    });
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : 'M3 exit failed.'}\n`);
    process.exitCode = 1;
  }
}
