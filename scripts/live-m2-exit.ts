import { spawn } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { parse, stringify } from 'yaml';

import { spentUsdOf } from '../src/cost/caps.js';
import { createDevHome, resolveFactoryHome } from '../src/dev/home.js';
import { assertLive, Budget } from '../src/dev/live-guard.js';
import { openEventLogReadOnly } from '../src/event-log/open.js';
import { runGit } from '../src/worktree/git.js';

export interface LiveM2ExitOptions {
  env: NodeJS.ProcessEnv;
  budget: Budget;
  runOnce: (index: number) => Promise<number>;
  stdout: (text: string) => void;
}

const MODEL_MESSAGE = 'Throwaway home models are not all grok-4.7.';
const RATE_MESSAGE = 'grok-4.7 has no rate in the throwaway home rate_table.';
const RATE_KEYS = ['inputPer1M', 'outputPer1M', 'cacheReadPer1M', 'cacheWritePer1M'] as const;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function roleIs(role: unknown, cli: string | null): boolean {
  return isRecord(role) && role.cli === cli && role.model === 'grok-4.7' && role.family === 'grok';
}

/** Whether a `rate_table` has a finite number for every token kind of `model`. */
export function ratesOk(table: unknown, model: string): boolean {
  if (!isRecord(table)) return false;
  const rate = table[model];
  return isRecord(rate) && RATE_KEYS.every((key) => typeof rate[key] === 'number' && Number.isFinite(rate[key]));
}

function assertGrokHome(home: string): void {
  const parsed: unknown = parse(readFileSync(join(home, 'config.yaml'), 'utf8'));
  if (!isRecord(parsed) || !isRecord(parsed.models)) throw new Error(MODEL_MESSAGE);
  const { models } = parsed;
  const modelsOk =
    roleIs(models.planner, 'cursor-agent') &&
    roleIs(models.builder, 'cursor-agent') &&
    roleIs(models.reviewer, 'cursor-agent') &&
    roleIs(models.visionJudge, null);
  if (!modelsOk) throw new Error(MODEL_MESSAGE);
  if (!ratesOk(parsed.rate_table, 'grok-4.7')) throw new Error(RATE_MESSAGE);
}

/** Refuses before any run unless the flag, the grok-4.7 roles and a numeric rate are all present. */
export async function liveM2Exit({ env, budget, runOnce, stdout }: LiveM2ExitOptions): Promise<number> {
  assertLive(env);
  assertGrokHome(resolveFactoryHome(env));
  for (let index = 0; index < 3; index += 1) {
    budget.add(await runOnce(index));
  }
  stdout('runs=3\n');
  return 0;
}

function budgetFrom(env: NodeJS.ProcessEnv): Budget {
  const raw = env.FACTORY_LIVE_BUDGET;
  if (raw === undefined || raw === '') return new Budget(15);
  return new Budget(Number(raw));
}

export function runFactory(args: readonly string[], cwd: string, env: NodeJS.ProcessEnv): Promise<{ exitCode: number; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn('factory', [...args], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    child.stdout?.on('data', () => undefined);
    const err = child.stderr;
    if (err) {
      err.setEncoding('utf8');
      err.on('data', (chunk: string) => {
        stderr += chunk;
      });
    }
    child.on('error', () => resolve({ exitCode: 127, stderr }));
    child.on('close', (code) => resolve({ exitCode: code ?? 1, stderr }));
  });
}

function spentOfLatest(env: NodeJS.ProcessEnv): number {
  const reader = openEventLogReadOnly({ env });
  try {
    const row = reader.query('SELECT run_id FROM runs ORDER BY started_at DESC LIMIT 1')[0];
    return row === undefined || typeof row.run_id !== 'string' ? 0 : spentUsdOf(reader, row.run_id);
  } finally {
    reader.close();
  }
}

const TICKET_MESSAGE = 'Set FACTORY_LIVE_TICKET to one Jira key.';
const ORIGIN_MESSAGE = 'The sample checkout has no origin.';

/** The live ticket. Throws the same message `readyForPass` uses when it is missing. */
function liveTicket(env: NodeJS.ProcessEnv): string {
  const ticket = env.FACTORY_LIVE_TICKET;
  if (!ticket) throw new Error(TICKET_MESSAGE);
  return ticket;
}

/** Refuses before a home is created when the ticket or the checkout origin is missing. Returns the origin URL. */
export function readyForPass(env: NodeJS.ProcessEnv, checkout: string): string {
  liveTicket(env);
  return originOf(env, checkout);
}

/** The origin URL of a checkout. Throws when it has none. */
export function originOf(env: NodeJS.ProcessEnv, checkout: string): string {
  const origin = runGit(env, checkout, ['remote', 'get-url', 'origin'], { profile: 'isolated' });
  if (!origin.ok || origin.stdout.trim() === '') throw new Error(ORIGIN_MESSAGE);
  return origin.stdout.trim();
}

export function gitOrThrow(env: NodeJS.ProcessEnv, cwd: string, args: readonly string[]): string {
  const result = runGit(env, cwd, args, { profile: 'isolated' });
  if (!result.ok) throw new Error(result.stderr || `git ${args.join(' ')} failed`);
  return result.stdout;
}

interface PassHome {
  home: string;
  checkout: string;
  env: NodeJS.ProcessEnv;
}

/**
 * One pass's throwaway home: the parent config, a repo config that matches this pass's checkout, and a
 * sandbox cloned from the parent checkout with the parent's origin URL.
 */
export function preparePassHome(options: {
  env: NodeJS.ProcessEnv;
  parentHome: string;
  parentCheckout: string;
  origin: string;
  index: number;
}): PassHome {
  const { env, parentHome, parentCheckout, origin, index } = options;
  const repoSource = readFileSync(join(parentHome, 'repos', 'todo-app.yaml'), 'utf8');
  const home = createDevHome(join(parentHome, `run-${index + 1}`), env);
  copyFileSync(join(parentHome, 'config.yaml'), join(home, 'config.yaml'));
  const checkout = join(home, 'cache', 'sandbox', 'todo-app');
  mkdirSync(join(home, 'cache', 'sandbox'), { recursive: true });
  gitOrThrow(env, parentHome, ['clone', '--quiet', '--no-hardlinks', parentCheckout, checkout]);
  gitOrThrow(env, checkout, ['remote', 'set-url', 'origin', origin]);
  const head = gitOrThrow(env, parentCheckout, ['rev-parse', 'HEAD']);
  gitOrThrow(env, checkout, ['checkout', '--quiet', '--detach', head]);
  mkdirSync(join(home, 'repos'), { recursive: true });
  const parsed: unknown = parse(repoSource);
  const dest = join(home, 'repos', 'todo-app.yaml');
  if (isRecord(parsed) && isRecord(parsed.match) && typeof parsed.match.path === 'string') {
    parsed.match.path = checkout;
    writeFileSync(dest, stringify(parsed));
  } else {
    writeFileSync(dest, repoSource);
  }
  return { home, checkout, env: { ...env, FACTORY_HOME: home } };
}

/**
 * One live pass in its own subhome. Tests never call this.
 */
async function realRunOnce(index: number): Promise<number> {
  const env = process.env;
  const parentCheckout = process.cwd();
  const ticket = liveTicket(env);
  const origin = readyForPass(env, parentCheckout);
  const parent = resolveFactoryHome(env);
  const pass = preparePassHome({ env, parentHome: parent, parentCheckout, origin, index });
  for (const args of [
    ['plan', ticket, '--json'],
    ['dev-approve', ticket],
    ['run', ticket, '--json'],
  ] as const) {
    const result = await runFactory(args, pass.checkout, pass.env);
    if (result.exitCode !== 0) throw new Error(result.stderr.trim() || `factory ${args[0]} exited ${result.exitCode}.`);
  }
  return spentOfLatest(pass.env);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = await liveM2Exit({
      env: process.env,
      budget: budgetFrom(process.env),
      runOnce: realRunOnce,
      stdout: (text) => process.stdout.write(text),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'M2 exit failed.';
    process.stderr.write(`${message}\n`);
    process.exitCode = 1;
  }
}
