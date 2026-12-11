import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { createPlanCommand } from '../../src/cli/plan.js';
import { createRecordingTicketSource, type RecordingTicketSource } from '../../src/ports/ticket-source.js';
import { parseEnvelope, runCapture, type CliRun } from '../support/cli-harness.js';
import { createFakeDeps } from '../support/fake-deps.js';
import { cleanupTempHomes, makeTempHome } from '../support/temp-home.js';
import { git } from '../support/work-repo.js';

const SLUG_NEXT = 'Use letters, digits, ".", "_" or "-" only, and not "." or "..".';

const repoNameInvalid = (name: string, file: string, reposDir: string) => ({
  code: 'repo_name_invalid',
  message: `The repo name "${name}" comes from "${file}", which is not a slug. Rename it to a slug, for example "my-app.yaml".`,
  where: join(reposDir, file),
  next: SLUG_NEXT,
});

const runNotFound = (repo: string) => ({
  code: 'run_not_found',
  message: `There is no running or stopped run for FE-123 in ${repo}. Nothing was signalled.`,
  where: 'FE-123',
  next: 'Check the ticket and run the command from the checkout of the repo the run belongs to.',
});

interface Box {
  checkout: string;
  reposDir: string;
  dbPath: string;
}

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

/** Throwaway home, a slug checkout, and one repo config whose file name is the case under test. */
function arrange(repoFile: string): Box {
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
    join(factoryHome, 'repos', repoFile),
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
  return { checkout, reposDir: join(factoryHome, 'repos'), dbPath: join(factoryHome, 'factory.db') };
}

const kill = (box: Box) => runCapture(['kill', 'FE-123', '--json'], { cwd: box.checkout });

const abandon = (box: Box) => runCapture(['abandon', 'FE-123', '--json'], { cwd: box.checkout });

function plan(box: Box): Promise<{ run: CliRun; source: RecordingTicketSource }> {
  const source = createRecordingTicketSource({ tickets: {} });
  return runCapture(['plan', 'FE-123', '--json'], {
    cwd: box.checkout,
    commands: { plan: createPlanCommand({ deps: createFakeDeps(), source }) },
  }).then((run) => ({ run, source }));
}

function expectRefused(run: CliRun, command: string, file: string, name: string, box: Box): void {
  expect(run.exitCode).toBe(2);
  const envelope = parseEnvelope(run);
  expect(envelope).toMatchObject({ command, ok: false, exit_code: 2, next_command: null });
  expect(envelope.errors).toEqual([repoNameInvalid(name, file, box.reposDir)]);
  expect(existsSync(box.dbPath)).toBe(false);
}

describe('repo name', () => {
  test('factory plan FE-123 with My App.yaml exits 2 repo_name_invalid, fetches no ticket and writes no run', async () => {
    const box = arrange('My App.yaml');

    const { run, source } = await plan(box);
    const status = await runCapture(['status', '--json'], { cwd: box.checkout });

    expectRefused(run, 'plan', 'My App.yaml', 'My App', box);
    expect(source.calls).toEqual([]);
    expect(parseEnvelope(status).data).toEqual({ schema_version: 1, rows: [] });
  });

  test('factory kill FE-123 with My App.yaml exits 2 repo_name_invalid and creates no database', async () => {
    const box = arrange('My App.yaml');

    const run = await kill(box);

    expectRefused(run, 'kill', 'My App.yaml', 'My App', box);
  });

  test('factory abandon FE-123 with My App.yaml exits 2 repo_name_invalid and creates no database', async () => {
    const box = arrange('My App.yaml');

    const run = await abandon(box);

    expectRefused(run, 'abandon', 'My App.yaml', 'My App', box);
  });

  test('factory kill FE-123 with example-frontend.yaml is run_not_found when there is no database', async () => {
    const box = arrange('example-frontend.yaml');

    const run = await kill(box);

    expect(run.exitCode).toBe(2);
    expect(parseEnvelope(run).errors).toEqual([runNotFound('example-frontend')]);
    expect(existsSync(box.dbPath)).toBe(false);
  });

  test('a repo name with a dot, an underscore or a dash is accepted', async () => {
    const cases = [
      { file: 'my.app.yaml', repo: 'my.app' },
      { file: 'my_app.yaml', repo: 'my_app' },
      { file: 'my-app.yaml', repo: 'my-app' },
    ] as const;
    const outcomes = [];
    for (const { file } of cases) {
      const box = arrange(file);
      const run = await kill(box);
      outcomes.push({
        file,
        exitCode: run.exitCode,
        error: parseEnvelope(run).errors[0],
        db: existsSync(box.dbPath),
      });
    }
    expect(outcomes).toEqual(
      cases.map(({ file, repo }) => ({
        file,
        exitCode: 2,
        error: runNotFound(repo),
        db: false,
      })),
    );
  });

  test('a repo name of . or .. is refused as repo_name_invalid and creates no database', async () => {
    const dot = arrange('..yaml');
    const dotRun = await kill(dot);
    const dots = arrange('...yaml');
    const dotsRun = await kill(dots);

    expect([
      { exitCode: dotRun.exitCode, errors: parseEnvelope(dotRun).errors, db: existsSync(dot.dbPath) },
      { exitCode: dotsRun.exitCode, errors: parseEnvelope(dotsRun).errors, db: existsSync(dots.dbPath) },
    ]).toEqual([
      { exitCode: 2, errors: [repoNameInvalid('.', '..yaml', dot.reposDir)], db: false },
      { exitCode: 2, errors: [repoNameInvalid('..', '...yaml', dots.reposDir)], db: false },
    ]);
  });
});
