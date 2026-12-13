import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';

import { parseEnvelope, runCapture } from '../support/cli-harness.js';
import { cleanupTempHomes, makeTempHome } from '../support/temp-home.js';
import { git } from '../support/work-repo.js';

const CHECKOUT = 'Check the ticket and run the command from the checkout of the repo the run belongs to.';
const CHECKOUT_SHORT = 'Check the ticket and run the command from the checkout the run belongs to.';

let previous: { HOME?: string; FACTORY_HOME?: string } = {};

beforeEach(() => {
  previous = { HOME: process.env.HOME, FACTORY_HOME: process.env.FACTORY_HOME };
});

afterEach(() => {
  for (const key of ['HOME', 'FACTORY_HOME'] as const) {
    const value = previous[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  cleanupTempHomes();
});

/** Throwaway home and an example-frontend checkout, with no event log. */
function arrange(): { checkout: string; dbPath: string } {
  const home = makeTempHome();
  const factoryHome = join(home, 'factory-home');
  const checkout = join(home, 'work', 'example-frontend');
  process.env.HOME = home;
  process.env.FACTORY_HOME = factoryHome;
  mkdirSync(checkout, { recursive: true });
  git(checkout, 'init', '-q', '-b', 'main');
  mkdirSync(join(factoryHome, 'repos'), { recursive: true });
  writeFileSync(join(factoryHome, '.factory-dev-home'), 'factory dev home marker\n');
  writeFileSync(join(factoryHome, 'config.yaml'), 'version: 1\n');
  writeFileSync(
    join(factoryHome, 'repos', 'example-frontend.yaml'),
    [
      'match:',
      `  path: ${checkout}`,
      'base_branch: main',
      'package_manager: npm',
      'install: npm ci',
      'gates:',
      '  lint: npm run lint',
      '  typecheck: npm run typecheck',
      '  test: npm run test',
      '',
    ].join('\n'),
  );
  return { checkout, dbPath: join(factoryHome, 'factory.db') };
}

test('factory resume FE-123 with no event log exits 2 and nothing was started', async () => {
  const box = arrange();

  const run = await runCapture(['resume', 'FE-123', '--json'], { cwd: box.checkout });

  expect(run.exitCode).toBe(2);
  expect(parseEnvelope(run).errors).toEqual([
    {
      code: 'run_not_found',
      message: 'There is no running or stopped run for FE-123 in example-frontend. Nothing was started.',
      where: 'FE-123',
      next: CHECKOUT,
    },
  ]);
  expect(existsSync(box.dbPath)).toBe(false);
});

test('factory approve FE-123 with no event log exits 2 and nothing was approved', async () => {
  const box = arrange();

  const run = await runCapture(['approve', 'FE-123', '--json'], { cwd: box.checkout });

  expect(run.exitCode).toBe(2);
  expect(parseEnvelope(run).errors).toEqual([
    {
      code: 'run_not_found',
      message: 'There is no running or stopped run for FE-123 in example-frontend. Nothing was approved.',
      where: 'ticket',
      next: CHECKOUT_SHORT,
    },
  ]);
  expect(existsSync(box.dbPath)).toBe(false);
});

test('factory revise FE-123 with no event log exits 2 and nothing was revised', async () => {
  const box = arrange();

  const run = await runCapture(['revise', 'FE-123', '--changes', 'tighten the copy', '--json'], { cwd: box.checkout });

  expect(run.exitCode).toBe(2);
  expect(parseEnvelope(run).errors).toEqual([
    {
      code: 'run_not_found',
      message: 'There is no running or stopped run for FE-123 in example-frontend. Nothing was revised.',
      where: 'ticket',
      next: CHECKOUT_SHORT,
    },
  ]);
  expect(existsSync(box.dbPath)).toBe(false);
});

test('factory outcome FE-123 accepted with no event log exits 2 and nothing was recorded', async () => {
  const box = arrange();

  const run = await runCapture(['outcome', 'FE-123', 'accepted', '--json'], { cwd: box.checkout });

  expect(run.exitCode).toBe(2);
  expect(parseEnvelope(run).errors).toEqual([
    {
      code: 'run_not_found',
      message: 'There is no run for FE-123 in example-frontend. Nothing was recorded.',
      where: 'FE-123',
      next: CHECKOUT,
    },
  ]);
  expect(existsSync(box.dbPath)).toBe(false);
});
