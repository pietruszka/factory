import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';

import { createFakeBrowserDriver } from '../../src/ports/browser-session.js';
import { createFakeSpawner } from '../../src/ports/spawner.js';
import { createFakeUiBrowser } from '../../src/ports/ui-browser.js';
import { repoNameOf } from '../../src/cli/checkout.js';
import { parseTicketKey } from '../../src/platform/ticket-key.js';
import { loadConfig } from '../../src/config/load.js';
import { openEventLogReadOnly, type EventLogReadOnly } from '../../src/event-log/open.js';
import { runGate } from '../../src/gates/gate.js';
import { preflight } from '../../src/preflight/preflight.js';
import { createRecordingCodeHost } from '../../src/ports/code-host.js';
import { createRecordingTicketSource } from '../../src/ports/ticket-source.js';
import { openBudget } from '../../src/cost/budget.js';
import { enterTicket } from '../../src/run/enter.js';
import { runVerifying } from '../../src/run/verifying.js';
import { sessionOf } from '../../src/session/session.js';
import type { WorkerRuntime } from '../../src/worker-runtime/types.js';
import { createWorktree } from '../../src/worktree/create.js';
import { eventLogSandbox, track } from '../support/event-log.js';
import { createFakeDeps, type FakeDeps } from '../support/fake-deps.js';
import { renderModelsSectionYaml } from '../../src/config/models.js';
import { createFakeWorkerRuntime, loadScenario } from '../support/fake-worker.js';
import { catalogSpy, preflightFixture, probe } from '../support/preflight.js';
import { cleanupRunStateTest, runStateFixture } from '../support/run-state.js';
import { makeWorkRepo } from '../support/work-repo.js';
import { scopeConfig } from '../support/write-scope.js';

const GATE_START = '2026-12-01T00:00:00.000Z';
const GATE_END = '2026-12-01T00:00:53.000Z';
const VERIFY_START = '2026-12-01T00:10:00.000Z';
const VERIFY_END = '2026-12-01T00:10:38.000Z';
const ROUTE_START = '2026-12-01T00:00:06.000Z';
const ROUTE_END = '2026-12-01T00:00:09.000Z';
const PREFLIGHT_END = '2026-12-01T00:00:06.000Z';

afterEach(async () => {
  await cleanupRunStateTest();
});

function at(iso: string): number {
  return Date.parse(iso);
}

/** The first clock read is the route start. The next read is the route end, 3s later. */
function routeClock(): FakeDeps {
  const deps = createFakeDeps({ start: at(ROUTE_START) });
  const read = deps.now.bind(deps);
  let jumped = false;
  deps.now = () => {
    const time = read();
    if (!jumped) {
      jumped = true;
      deps.advance(3000);
    }
    return time;
  };
  return deps;
}

/** After the route end read, the clock moves so preflight starts later. */
function acceptedRouteClock(): FakeDeps {
  const deps = routeClock();
  const read = deps.now.bind(deps);
  let reads = 0;
  deps.now = () => {
    const time = read();
    reads += 1;
    if (reads === 2) deps.advance(6000);
    return time;
  };
  return deps;
}

/** The acceptance check reads the latest test gate between its start read and its end read. */
function acReader(reader: EventLogReadOnly, deps: FakeDeps): EventLogReadOnly {
  return {
    query: (sql, ...params) => {
      if (sql.includes('gates.test')) deps.advance(38_000);
      return reader.query(sql, ...params);
    },
    close: () => reader.close(),
  };
}

const runtime: WorkerRuntime = {
  id: 'test-span',
  capabilities: () => ({ resume: false, readOnly: true, structuredOutput: false }),
  detectVersion: () => Promise.resolve('0'),
  start: () => {
    throw new Error('this span test does not start a worker');
  },
};

test('a gate event records the clock before the command and the clock after it', async () => {
  const state = runStateFixture();
  state.fx.deps.advance(at(GATE_START) - state.fx.deps.now());

  await runGate({
    env: state.context.env,
    deps: state.fx.deps,
    log: state.fx.log,
    reader: state.fx.reader,
    repo: 'example-frontend',
    ticket: 'FE-123',
    runId: 'run-1',
    gate: 'test',
    command: 'npm test',
    cwd: state.fx.repo.path,
    timeoutMs: 60_000,
    run: () => {
      state.fx.deps.advance(53_000);
      return Promise.resolve({ exitCode: 0, output: 'ok\n', timedOut: false });
    },
  });

  const event = state.rows("SELECT started_at, ended_at, payload_json FROM events WHERE type = 'gate'")[0];
  expect(event?.started_at).toBe(GATE_START);
  expect(event?.ended_at).toBe(GATE_END);
  expect(JSON.parse(String(event?.payload_json))).toEqual({
    command: 'npm test',
    exit_code: 0,
    timed_out: false,
    log_path: 'runs/run-1/evidence/gates/test-1.log',
  });
});

test('a verifier event records the clock before its checks and the clock after them', async () => {
  const state = runStateFixture();
  createWorktree(state.fx.options());
  writeFileSync(join(state.worktree, 'src', 'app.ts'), 'export const app = 2;\n');
  state.arrange('gating');
  state.fx.deps.advance(at(VERIFY_START) - state.fx.deps.now());
  const loaded = loadConfig({ env: state.fx.sb.env, repoPath: state.fx.repo.path });
  const scratch = join(state.fx.sb.tmp, 'scratch');
  mkdirSync(scratch, { recursive: true });

  const run = sessionOf({
    env: state.context.env,
    deps: state.fx.deps,
    log: state.fx.log,
    reader: acReader(state.fx.reader, state.fx.deps),
  }).getRun('run-1');

  await runVerifying(run, {
    config: loaded.config,
    worktree: state.worktree,
    model: 'test-model',
    runtime,
    writeScope: { config: scopeConfig(), tempDir: scratch },
    budget: openBudget(run, { rateTable: {}, minutes: 30, expectedUsage: [] }),
    gateRun: () => Promise.resolve({ exitCode: 0, output: '', timedOut: false }),
    ui: { spawner: createFakeSpawner(), browser: createFakeUiBrowser(), pages: createFakeBrowserDriver() },
    plan: {
      allowedPaths: ['src/app.ts'],
      denyPaths: [],
      checks: [{ ac: 1, manual: 'checked by hand' }],
      parts: [],
      repro: undefined,
    },
  });

  const events = state.rows("SELECT payload_json, started_at, ended_at FROM events WHERE type = 'verifier' ORDER BY id");
  const parsed = events.map((event) => ({
    started_at: event.started_at,
    ended_at: event.ended_at,
    payload: JSON.parse(String(event.payload_json)) as { verifier: string; status: string },
  }));
  expect(parsed).toEqual([
    { started_at: VERIFY_START, ended_at: VERIFY_START, payload: { verifier: 'plan_conformance', status: 'pass' } },
    { started_at: VERIFY_START, ended_at: VERIFY_END, payload: { verifier: 'ac_check', status: 'pass' } },
  ]);
});

test('a route event records the clock when routing starts and the clock when it is stored', async () => {
  const sb = eventLogSandbox();
  const repo = makeWorkRepo(join(sb.tmp, 'work', 'example-frontend'));
  mkdirSync(join(sb.home, 'repos'), { recursive: true });
  writeFileSync(join(sb.home, 'config.yaml'), 'version: 1\n');
  writeFileSync(
    join(sb.home, 'repos', 'example-frontend.yaml'),
    ['match:', `  path: ${repo.path}`, 'base_branch: main', 'package_manager: npm', 'install: npm ci', 'gates:', '  lint: npm run lint', '  typecheck: npm run typecheck', '  test: npm test', ''].join('\n'),
  );
  const loaded = loadConfig({ env: sb.env, repoPath: repo.path });

  await expect(
    enterTicket({
      command: 'plan',
      env: sb.env,
      deps: routeClock(),
      checkout: repo.path,
      repo: repoNameOf(sb.env, repo.path),
      config: loaded.config,
      configHash: loaded.hash.digest,
      ticket: parseTicketKey('FE-123', 'factory plan FE-123'),
      packageVersion: '0.0.0-test',
      model: 'test-model',
      probe: probe(),
      loadCatalog: catalogSpy().loadCatalog,
      codeHost: createRecordingCodeHost({}),
      source: createRecordingTicketSource({
        tickets: {
          'FE-123': {
            key: 'FE-123',
            summary: 'Example summary',
            description: 'Example description.',
            acceptanceCriteria: 'Given a route, the event stores both times.',
            status: 'To Do',
          },
        },
      }),
    }),
  ).rejects.toMatchObject({ code: 'route_refused' });

  const reader = track(openEventLogReadOnly({ env: sb.env }));
  const event = reader.query("SELECT started_at, ended_at, payload_json FROM events WHERE type = 'route'")[0];
  expect(event?.started_at).toBe(ROUTE_START);
  expect(event?.ended_at).toBe(ROUTE_END);
  expect(Object.keys(JSON.parse(String(event?.payload_json)))).toEqual([
    'flow',
    'tier',
    'size',
    'clarity',
    'ui_involvement',
    'contract_need',
    'rule',
    'decision',
    'reason',
    'next',
    'paths',
  ]);
});

test('an accepted route event ends before preflight starts', async () => {
  const sb = eventLogSandbox();
  const repo = makeWorkRepo(join(sb.tmp, 'work', 'example-frontend'));
  mkdirSync(join(sb.home, 'repos'), { recursive: true });
  writeFileSync(join(sb.home, 'config.yaml'), 'version: 1\n');
  writeFileSync(
    join(sb.home, 'repos', 'example-frontend.yaml'),
    [
      'match:',
      `  path: ${repo.path}`,
      'base_branch: main',
      'package_manager: npm',
      'install: npm ci',
      'gates:',
      '  lint: npm run lint',
      '  typecheck: npm run typecheck',
      '  test: npm test',
      'risk_tiers:',
      '  T0:',
      '    - docs/**',
      '  T1:',
      '    - src/**',
      '  T2:',
      '    - package.json',
      '',
    ].join('\n'),
  );
  const loaded = loadConfig({ env: sb.env, repoPath: repo.path });

  await expect(
    enterTicket({
      command: 'plan',
      env: sb.env,
      deps: acceptedRouteClock(),
      checkout: repo.path,
      repo: repoNameOf(sb.env, repo.path),
      config: loaded.config,
      configHash: loaded.hash.digest,
      ticket: parseTicketKey('FE-123', 'factory plan FE-123'),
      packageVersion: '0.0.0-test',
      model: 'test-model',
      probe: probe('v24.1.0', async () => 'git version 1.0.0'),
      loadCatalog: catalogSpy().loadCatalog,
      codeHost: createRecordingCodeHost({}),
      source: createRecordingTicketSource({
        tickets: {
          'FE-123': {
            key: 'FE-123',
            summary: 'Example summary',
            description: 'src/app.ts',
            acceptanceCriteria: 'Given an accepted route, the span ends before preflight.',
            status: 'To Do',
          },
        },
      }),
    }),
  ).rejects.toMatchObject({ code: 'git_too_old' });

  const reader = track(openEventLogReadOnly({ env: sb.env }));
  const routeEvent = reader.query("SELECT id, started_at, ended_at, payload_json FROM events WHERE type = 'route'")[0];
  const preflightEvent = reader.query("SELECT id, started_at FROM events WHERE type = 'preflight'")[0];
  expect(routeEvent?.started_at).toBe(ROUTE_START);
  expect(routeEvent?.ended_at).toBe(ROUTE_END);
  expect(Date.parse(String(preflightEvent?.started_at))).toBeGreaterThan(Date.parse(ROUTE_END));
  expect(Number(routeEvent?.id)).toBeLessThan(Number(preflightEvent?.id));
  expect(Object.keys(JSON.parse(String(routeEvent?.payload_json)))).toEqual([
    'flow',
    'tier',
    'size',
    'clarity',
    'ui_involvement',
    'contract_need',
    'rule',
    'decision',
    'reason',
    'next',
    'paths',
  ]);
});

test('an accepted plan writes routing after preflight', async () => {
  const sb = eventLogSandbox();
  const repo = makeWorkRepo(join(sb.tmp, 'work', 'example-frontend'));
  mkdirSync(join(sb.home, 'repos'), { recursive: true });
  writeFileSync(join(sb.home, 'config.yaml'), `version: 1\n${renderModelsSectionYaml()}\n`);
  writeFileSync(
    join(sb.home, 'repos', 'example-frontend.yaml'),
    [
      'match:',
      `  path: ${repo.path}`,
      'base_branch: main',
      'package_manager: npm',
      'install: npm ci',
      'gates:',
      '  lint: npm run lint',
      '  typecheck: npm run typecheck',
      '  test: npm test',
      'risk_tiers:',
      '  T0:',
      '    - docs/**',
      '  T1:',
      '    - src/**',
      '  T2:',
      '    - package.json',
      '',
    ].join('\n'),
  );
  writeFileSync(join(repo.path, 'package.json'), `${JSON.stringify({
    name: 'example-frontend',
    private: true,
    scripts: { lint: 'eslint .', typecheck: 'tsc --noEmit', test: 'vitest run' },
  })}\n`);
  writeFileSync(join(repo.path, 'package-lock.json'), '');
  const loaded = loadConfig({ env: sb.env, repoPath: repo.path });
  const scratch = join(sb.tmp, 'scratch');
  mkdirSync(scratch, { recursive: true });
  const scenario = loadScenario(join(import.meta.dirname, '..', 'fixtures', 'worker-scenarios', 'plan-only.json'));

  const planned = await enterTicket({
    command: 'plan',
    env: sb.env,
    deps: createFakeDeps({ start: at(ROUTE_START) }),
    checkout: repo.path,
    repo: repoNameOf(sb.env, repo.path),
    config: loaded.config,
    configHash: loaded.hash.digest,
    ticket: parseTicketKey('FE-123', 'factory plan FE-123'),
    packageVersion: '0.0.0-test',
    model: 'test-model',
    probe: probe(),
    loadCatalog: catalogSpy().loadCatalog,
    writeScope: { config: scopeConfig(), tempDir: scratch },
    runtime: ({ deps, log, spawner, processTable }) =>
      createFakeWorkerRuntime({ scenario, spawner, processTable, deps, eventLog: log }),
    codeHost: createRecordingCodeHost({}),
    source: createRecordingTicketSource({
      tickets: {
        'FE-123': {
          key: 'FE-123',
          summary: 'Example summary',
          description: 'src/app.ts',
          acceptanceCriteria: 'Given an accepted plan, routing is written after preflight.',
          status: 'To Do',
        },
      },
    }),
  });
  expect(planned.data.status).toBe('awaiting_approval');

  const reader = track(openEventLogReadOnly({ env: sb.env }));
  const rows = reader.query('SELECT id, type, payload_json FROM events ORDER BY id');
  const preflightId = Number(rows.find((row) => row.type === 'preflight')?.id);
  const routingId = Number(rows.find((row) => {
    if (row.type !== 'run_status') return false;
    const payload = JSON.parse(String(row.payload_json)) as { to?: string };
    return payload.to === 'routing';
  })?.id);
  expect(preflightId).toBeGreaterThan(0);
  expect(routingId).toBeGreaterThan(preflightId);
});

test('a preflight event records the clock when preflight starts and the clock when its checks end', async () => {
  const fx = preflightFixture();
  fx.deps.advance(at(GATE_START) - fx.deps.now());

  await preflight(
    fx.options({
      probe: probe('v24.1.0', async () => {
        fx.deps.advance(6000);
        return 'git version 2.47.1';
      }),
    }),
  );

  const event = fx.events('preflight')[0];
  expect(event?.started_at).toBe(GATE_START);
  expect(event?.ended_at).toBe(PREFLIGHT_END);
  expect(Object.keys(JSON.parse(String(event?.payload_json)))).toEqual(['ok', 'checks']);
});
