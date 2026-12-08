import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { parse } from 'yaml';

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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function roleIs(role: unknown, cli: string | null): boolean {
  return isRecord(role) && role.cli === cli && role.model === 'grok-4.7' && role.family === 'grok';
}

function ratesOk(table: unknown): boolean {
  if (!isRecord(table)) return false;
  const rate = table['grok-4.7'];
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
  if (!ratesOk(parsed.rate_table)) throw new Error(RATE_MESSAGE);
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

function runFactory(args: readonly string[], cwd: string, env: NodeJS.ProcessEnv): Promise<{ exitCode: number; stderr: string }> {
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

/**
 * One live pass in its own subhome. Tests never call this.
 * shortcut: `dev-approve` refuses a worker that is not the fake worker, so a live model run cannot be approved until that guard changes.
 */
async function realRunOnce(index: number): Promise<number> {
  const env = process.env;
  const ticket = env.FACTORY_LIVE_TICKET;
  if (!ticket) throw new Error('Set FACTORY_LIVE_TICKET to one Jira key.');
  const checkout = process.cwd();
  const origin = runGit(env, checkout, ['remote', 'get-url', 'origin'], { profile: 'isolated' });
  if (!origin.ok || origin.stdout.trim() === '') throw new Error('The sample checkout has no origin.');
  const parent = resolveFactoryHome(env);
  const home = createDevHome(join(parent, `run-${index + 1}`), env);
  writeFileSync(join(home, 'config.yaml'), readFileSync(join(parent, 'config.yaml')));
  const childEnv = { ...env, FACTORY_HOME: home };
  for (const args of [
    ['plan', ticket, '--json'],
    ['dev-approve', ticket],
    ['run', ticket, '--json'],
  ] as const) {
    const result = await runFactory(args, checkout, childEnv);
    if (result.exitCode !== 0) throw new Error(result.stderr.trim() || `factory ${args[0]} exited ${result.exitCode}.`);
  }
  return spentOfLatest(childEnv);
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
