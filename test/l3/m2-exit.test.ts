import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { parse, stringify } from 'yaml';
import { afterEach, describe, expect, test } from 'vitest';

import { createPlanCommand, type PlanCommandOptions } from '../../src/cli/plan.js';
import { createRunCommand } from '../../src/cli/run.js';
import { renderModelsSectionYaml, type CompleteModelsSection } from '../../src/config/models.js';
import { STARTER_RISK_TIERS } from '../../src/config/starter.js';
import { renderM2ExitReport } from '../../src/cost/exit-report.js';
import { overheadSummary } from '../../src/cost/overhead.js';
import { createDevHome } from '../../src/dev/home.js';
import { Budget, BudgetExceeded } from '../../src/dev/live-guard.js';
import { openEventLog, openEventLogReadOnly } from '../../src/event-log/open.js';
import { runGate, type GateRunner } from '../../src/gates/gate.js';
import { createRecordingCodeHost } from '../../src/ports/code-host.js';
import { createRecordingTicketSource } from '../../src/ports/ticket-source.js';
import { createPosixProcessTable } from '../../src/ports/process-table.js';
import { createPosixSpawner } from '../../src/ports/spawner.js';
import { preflight } from '../../src/preflight/preflight.js';
import { createRunFolder } from '../../src/run-folder/create.js';
import type { RunStateContext } from '../../src/run-state/context.js';
import { runSteps } from '../../src/run-state/step-runner.js';
import { startRun } from '../../src/run-state/start.js';
import { transition } from '../../src/run-state/transition.js';
import { runById } from '../../src/session/run.js';
import type { WorkerRuntime } from '../../src/worker-runtime/types.js';
import { createWorktree } from '../../src/worktree/create.js';
import { installWorktree } from '../../src/worktree/install.js';
import { liveM2Exit, preparePassHome, readyForPass } from '../../scripts/live-m2-exit.js';
import { parseEnvelope, runCapture } from '../support/cli-harness.js';
import { eventLogSandbox, runInput, track } from '../support/event-log.js';
import { createFakeDeps } from '../support/fake-deps.js';
import { createFakeWorkerRuntime, loadScenario } from '../support/fake-worker.js';
import { catalogSpy, probe } from '../support/preflight.js';
import { cleanupRunStateTest, instrument } from '../support/run-state.js';
import { git, makeWorkRepo } from '../support/work-repo.js';

const CLOCK_START = '2023-11-14T22:13:20.000Z';
const AFTER_PREFLIGHT = '2023-11-14T22:13:24.000Z';

const REPORT = `# M2 exit report (FAC-81)

## Runs

| Run | Cost USD | Duration ms | Status | Draft PR |
| --- | --- | --- | --- | --- |
| run_0001 | 1.25 | 100000 | passed | 41 |
| run_0002 | 2.50 | 120000 | passed | 42 |
| run_0003 | 6.00 | 90000 | budget | none |

## NFR-13

Mid-step cap enforcement is deferred. Cursor agent is started with --output-format stream-json and usage is read from the terminal result event, so a mid-step dollar cap cannot fire.

| Run | Cap USD | Spent USD | Overshoot USD |
| --- | --- | --- | --- |
| run_0001 | 5.00 | 1.25 | 0.00 |
| run_0002 | 5.00 | 2.50 | 0.00 |
| run_0003 | 5.00 | 6.00 | 1.00 |

Cursor agent streams usage: no

## NFR-18

Orchestrator time excludes model steps, gate commands and waiting in awaiting_approval. Startup is preflight plus worktree creation and excludes install. Limits: 30000 ms, 5 percent of duration, startup 20000 ms.

| Run | Total ms | Orchestrator ms | Startup ms | Result |
| --- | --- | --- | --- | --- |
| run_0001 | 100000 | 10000 | 5000 | over |
| run_0002 | 120000 | 4000 | 2000 | within |
| run_0003 | 90000 | 2000 | 1000 | within |

## OpenCode smoke (M2-13)

not run
`;

const GROK_ROLE = { cli: 'cursor-agent' as const, model: 'grok-4.7', family: 'grok' };

afterEach(cleanupRunStateTest);

describe('orchestrator overhead from a fake-worker run', () => {
  test('reports orchestrator time and total time from the scripted clock', async () => {
    const sb = eventLogSandbox();
    const repo = makeWorkRepo(join(sb.tmp, 'work', 'example-frontend'));
    writeFileSync(join(repo.path, 'package.json'), '{"name":"example-frontend","private":true,"scripts":{"lint":"eslint .","typecheck":"tsc --noEmit","test":"vitest run"}}\n');
    writeFileSync(join(repo.path, 'package-lock.json'), '');
    mkdirSync(join(sb.home, 'repos'), { recursive: true });
    writeFileSync(join(sb.home, 'config.yaml'), `version: 1\n${renderModelsSectionYaml()}\n`);
    writeFileSync(
      join(sb.home, 'repos', 'example-frontend.yaml'),
      ['match:', `  path: ${repo.path}`, 'base_branch: main', 'package_manager: npm', 'install: npm ci', 'gates:', '  lint: npm run lint', '  typecheck: npm run typecheck', '  test: npm test', ''].join('\n'),
    );

    const deps = createFakeDeps({ start: 1700000000000 });
    const log = track(openEventLog({ env: sb.env, deps }));
    const reader = track(openEventLogReadOnly({ env: sb.env }));
    const context: RunStateContext = { env: sb.env, deps, log, reader };
    startRun(context, runInput({ base_commit: repo.baseCommit, started_at: CLOCK_START }));
    const codeHost = createRecordingCodeHost({});

    await preflight({
      env: sb.env,
      repoPath: repo.path,
      originUrl: null,
      deps,
      probe: probe('v24.1.0', async () => {
        deps.advance(4000);
        return 'git version 2.47.1';
      }),
      loadCatalog: catalogSpy().loadCatalog,
      run: { context, runId: 'run-1' },
    });
    const created = createWorktree({
      env: sb.env,
      deps,
      log,
      reader,
      runId: 'run-1',
      repo: 'example-frontend',
      ticket: 'FE-123',
      repoPath: repo.path,
      baseCommit: repo.baseCommit,
      mode: 'linked',
    });
    await installWorktree({
      env: sb.env,
      deps,
      log,
      reader,
      runId: 'run-1',
      repoPath: repo.path,
      path: created.path,
      run: () => {
        deps.advance(3000);
        return Promise.resolve({ exitCode: 0 });
      },
    });
    transition(context, 'run-1', 'routing');
    transition(context, 'run-1', 'planning');
    const inner = createFakeWorkerRuntime({
      scenario: loadScenario(join(import.meta.dirname, '..', 'fixtures', 'worker-scenarios', 'final-json.json')),
      spawner: createPosixSpawner({ processTable: createPosixProcessTable(), deps }),
      processTable: createPosixProcessTable(),
      deps,
    });
    const wrapped = instrument({
      ...inner,
      start: (request) => {
        deps.advance(70000);
        return inner.start(request);
      },
    });
    createRunFolder({ env: sb.env, repo: 'example-frontend', ticket: 'FE-123' });
    await runSteps({
      run: runById(context, 'run-1'),
      runtime: wrapped.runtime,
      phase: 'planning',
      cwd: created.path,
      steps: [{ stepId: 'plan', role: 'planner', model: 'gpt-5.3-codex-high', prompt: 'Write the plan.' }],
    });
    const gateRun: GateRunner = () => {
      deps.advance(8000);
      return Promise.resolve({ exitCode: 0, output: 'ok', timedOut: false });
    };
    await runGate({
      env: sb.env,
      deps,
      log,
      reader,
      repo: 'example-frontend',
      ticket: 'FE-123',
      runId: 'run-1',
      gate: 'lint',
      command: 'npm run lint',
      cwd: created.path,
      timeoutMs: 1000,
      run: gateRun,
    });
    transition(context, 'run-1', 'awaiting_approval');
    deps.advance(20000);
    transition(context, 'run-1', 'building');
    transition(context, 'run-1', 'needs_human');

    expect(overheadSummary(reader, 'run-1')).toEqual({
      total_ms: 105000,
      orchestrator_ms: 7000,
      startup_ms: 4000,
      model_ms: 70000,
      gate_ms: 8000,
      operator_ms: 20000,
      nfr18: 'over',
    });
    const preflightEvent = reader.query('SELECT purpose, started_at, ended_at FROM events WHERE run_id = ? AND type = ?', 'run-1', 'preflight')[0];
    expect(preflightEvent).toMatchObject({ purpose: 'orchestrator', started_at: CLOCK_START, ended_at: AFTER_PREFLIGHT });
    const createdEvent = reader.query('SELECT purpose, started_at, ended_at FROM events WHERE run_id = ? AND type = ?', 'run-1', 'worktree_created')[0];
    expect(createdEvent).toMatchObject({ purpose: 'orchestrator', started_at: AFTER_PREFLIGHT, ended_at: AFTER_PREFLIGHT });
    expect(codeHost.calls).toEqual([]);
  });
});

function grokModels(plannerModel = 'grok-4.7'): CompleteModelsSection {
  const planner = plannerModel === 'grok-4.7' ? GROK_ROLE : { cli: 'cursor-agent' as const, model: plannerModel, family: 'gpt' };
  return {
    planner,
    builder: GROK_ROLE,
    reviewer: GROK_ROLE,
    filter: { cli: 'cursor-agent', model: 'gpt-5.3-codex-high', family: 'gpt' },
    visionJudge: { cli: null, model: 'grok-4.7', family: 'grok' },
  };
}

function throwawayHome(models: CompleteModelsSection, rate: boolean): NodeJS.ProcessEnv {
  const sb = eventLogSandbox();
  createDevHome(sb.home, sb.env);
  const rates = rate
    ? 'rate_table:\n  grok-4.7:\n    inputPer1M: 1\n    outputPer1M: 1\n    cacheReadPer1M: 1\n    cacheWritePer1M: 1\n'
    : '';
  writeFileSync(join(sb.home, 'config.yaml'), `version: 1\n${renderModelsSectionYaml(models)}\n${rates}`);
  return sb.env;
}

describe('the opt-in M2 exit script', () => {
  test('refuses without FACTORY_LIVE=1 and starts nothing', async () => {
    let calls = 0;

    await expect(
      liveM2Exit({
        env: {},
        budget: new Budget(1),
        runOnce: () => {
          calls += 1;
          return Promise.resolve(2);
        },
        stdout: () => undefined,
      }),
    ).rejects.toThrow('FACTORY_LIVE=1 is required for live runs.');
    expect(calls).toBe(0);
  });

  test('refuses when the throwaway home has no grok-4.7 rate and starts nothing', async () => {
    let calls = 0;

    await expect(
      liveM2Exit({
        env: { ...throwawayHome(grokModels(), false), FACTORY_LIVE: '1' },
        budget: new Budget(1),
        runOnce: () => {
          calls += 1;
          return Promise.resolve(2);
        },
        stdout: () => undefined,
      }),
    ).rejects.toThrow('grok-4.7 has no rate in the throwaway home rate_table.');
    expect(calls).toBe(0);
  });

  test('refuses when a role is not grok-4.7 and starts nothing', async () => {
    let calls = 0;

    await expect(
      liveM2Exit({
        env: { ...throwawayHome(grokModels('gpt-5.3-codex-high'), true), FACTORY_LIVE: '1' },
        budget: new Budget(1),
        runOnce: () => {
          calls += 1;
          return Promise.resolve(2);
        },
        stdout: () => undefined,
      }),
    ).rejects.toThrow('Throwaway home models are not all grok-4.7.');
    expect(calls).toBe(0);
  });

  test('stops after a run whose cost reaches the scripted budget and does not start the next run', async () => {
    let calls = 0;

    await expect(
      liveM2Exit({
        env: { ...throwawayHome(grokModels(), true), FACTORY_LIVE: '1' },
        budget: new Budget(1),
        runOnce: () => {
          calls += 1;
          return Promise.resolve(2);
        },
        stdout: () => undefined,
      }),
    ).rejects.toThrow(BudgetExceeded);
    expect(calls).toBe(1);
  });
});

describe('M2 exit report from a scripted 3-run log', () => {
  test('lists cost, duration, status, draft PR number and the NFR-13 and NFR-18 results', () => {
    const sb = eventLogSandbox();
    const deps = createFakeDeps({ start: 1700000000000 });
    const log = track(openEventLog({ env: sb.env, deps }));
    const reader = track(openEventLogReadOnly({ env: sb.env }));

    const addRun = (runId: string, status: 'passed' | 'budget', startedAt: string, endedAt: string, cost: number, draft: number | undefined, spans: { preflightEnd: string; stepStart: string; stepEnd: string; gateEnd: string; approval: string; building: string }): void => {
      log.insertRun(runInput({ run_id: runId, status, started_at: startedAt, ended_at: endedAt, cap_usd_effective: 5 }));
      log.appendEvent({
        run_id: runId,
        type: 'preflight',
        purpose: 'orchestrator',
        started_at: startedAt,
        ended_at: spans.preflightEnd,
        status: 'ok',
        payload: { ok: true, checks: ['toolchain'] },
      });
      log.upsertStep({ run_id: runId, step: 'plan', role: 'planner', status: 'done', started_at: spans.stepStart, ended_at: spans.stepEnd });
      log.appendEvent({
        run_id: runId,
        type: 'gate',
        started_at: spans.stepEnd,
        ended_at: spans.gateEnd,
        status: 'ok',
        payload: { command: 'npm test', exit_code: 0, timed_out: false, log_path: 'evidence/gates/test-1.log' },
      });
      log.appendEvent({ run_id: runId, type: 'run_status', started_at: spans.approval, payload: { from: 'planning', to: 'awaiting_approval' } });
      log.appendEvent({ run_id: runId, type: 'run_status', started_at: spans.building, payload: { from: 'awaiting_approval', to: 'building' } });
      log.appendEvent({ run_id: runId, type: 'usage', cost_usd: cost });
      if (draft !== undefined) {
        log.appendEvent({ run_id: runId, type: 'draft_pr', payload: { number: draft } });
      }
    };

    addRun('run_0001', 'passed', '2023-11-14T22:13:20.000Z', '2023-11-14T22:15:00.000Z', 1.25, 41, {
      preflightEnd: '2023-11-14T22:13:25.000Z',
      stepStart: '2023-11-14T22:13:25.000Z',
      stepEnd: '2023-11-14T22:14:35.000Z',
      gateEnd: '2023-11-14T22:14:45.000Z',
      approval: '2023-11-14T22:14:45.000Z',
      building: '2023-11-14T22:14:55.000Z',
    });
    addRun('run_0002', 'passed', '2023-11-14T23:00:00.000Z', '2023-11-14T23:02:00.000Z', 2.5, 42, {
      preflightEnd: '2023-11-14T23:00:02.000Z',
      stepStart: '2023-11-14T23:00:02.000Z',
      stepEnd: '2023-11-14T23:01:42.000Z',
      gateEnd: '2023-11-14T23:01:52.000Z',
      approval: '2023-11-14T23:01:52.000Z',
      building: '2023-11-14T23:01:58.000Z',
    });
    addRun('run_0003', 'budget', '2023-11-15T00:00:00.000Z', '2023-11-15T00:01:30.000Z', 6, undefined, {
      preflightEnd: '2023-11-15T00:00:01.000Z',
      stepStart: '2023-11-15T00:00:01.000Z',
      stepEnd: '2023-11-15T00:01:21.000Z',
      gateEnd: '2023-11-15T00:01:26.000Z',
      approval: '2023-11-15T00:01:26.000Z',
      building: '2023-11-15T00:01:29.000Z',
    });

    expect(renderM2ExitReport(reader, { smoke: 'not run' })).toBe(REPORT);
  });
});

const ORIGIN = 'https://example.invalid/sandbox.git';
const TICKET_KEY = 'APP-1';
const PLAN_BODY = [
  '---',
  'allowed_paths:',
  '  - src/app.ts',
  '  - src/new-file.ts',
  'deny_paths: []',
  'ac_checks:',
  '  - ac: 1',
  '    manual: "checked by hand"',
  'open_questions: []',
  '---',
  '',
  '# Plan',
  '',
  'Example plan.',
  '',
].join('\n');
const PASS_COST = { rateTable: {}, minutes: 30, expectedUsage: [] };
const SCENARIOS = join(import.meta.dirname, '..', 'fixtures', 'worker-scenarios');
const STEP_FILE: Record<string, string> = {
  'review-1': 'review-approve',
  'review-2': 'review-approve',
  'review-3': 'review-approve',
  'review-fix-1': 'fix-ok',
  'review-fix-2': 'fix-ok',
  'fix-1': 'fix-ok',
  'fix-2': 'fix-ok',
  'verify-fix-1': 'fix-ok',
  'verify-fix-2': 'fix-ok',
};

const TICKET = {
  key: TICKET_KEY,
  summary: 'Example summary',
  description: 'Example description `src/app.ts`.',
  acceptanceCriteria: 'Example criteria',
  status: 'To Do',
  labels: ['flow-a'],
};

function passRuntime(planScenario: string): NonNullable<PlanCommandOptions['runtime']> {
  return ({ deps, log, spawner, processTable }) => {
    const workers = new Map<string, WorkerRuntime>();
    const workerFor = (stepId: string): WorkerRuntime => {
      const cached = workers.get(stepId);
      if (cached) return cached;
      const named = STEP_FILE[stepId] ?? 'build-edit';
      const created = createFakeWorkerRuntime({
        scenario: loadScenario(stepId === 'plan' ? planScenario : join(SCENARIOS, `${named}.json`)),
        spawner,
        processTable,
        deps,
        eventLog: log,
      });
      workers.set(stepId, created);
      return created;
    };
    return {
      id: 'fake-worker',
      capabilities: () => workerFor('plan').capabilities(),
      detectVersion: () => workerFor('plan').detectVersion(),
      start: (request) => workerFor(request.stepId).start(request),
    };
  };
}

describe('one m2 exit pass in its own subhome', () => {
  test('refuses before any command when the ticket or the origin is missing', () => {
    expect(() => readyForPass({ FACTORY_LIVE: '1' }, join('unused', 'checkout'))).toThrow(
      'Set FACTORY_LIVE_TICKET to one Jira key.',
    );
    const sb = eventLogSandbox();
    const checkout = join(sb.tmp, 'checkout');
    mkdirSync(checkout);
    git(checkout, 'init', '-q', '-b', 'main');
    expect(() => readyForPass({ HOME: sb.tmp, FACTORY_LIVE_TICKET: TICKET_KEY }, checkout)).toThrow(
      'The sample checkout has no origin.',
    );
  });

  test('plans, dev-approves and runs one pass in the subhome the script prepares', async () => {
    const sb = eventLogSandbox();
    createDevHome(sb.home, sb.env);
    const parentCheckout = join(sb.home, 'cache', 'sandbox', 'todo-app');
    mkdirSync(parentCheckout, { recursive: true });
    git(parentCheckout, 'init', '-q', '-b', 'main');
    mkdirSync(join(parentCheckout, 'src'));
    writeFileSync(join(parentCheckout, 'src', 'app.ts'), 'export const app = 1;\n');
    writeFileSync(join(parentCheckout, 'package.json'), `${JSON.stringify({ name: 'sandbox-app', private: true })}\n`);
    writeFileSync(join(parentCheckout, 'package-lock.json'), '');
    git(parentCheckout, 'add', '.');
    git(parentCheckout, 'commit', '-q', '-m', 'first');
    git(parentCheckout, 'remote', 'add', 'origin', ORIGIN);
    writeFileSync(join(sb.home, 'config.yaml'), `version: 1\n${renderModelsSectionYaml()}\n`);
    mkdirSync(join(sb.home, 'repos'), { recursive: true });
    writeFileSync(
      join(sb.home, 'repos', 'todo-app.yaml'),
      stringify({
        match: { path: parentCheckout },
        base_branch: 'main',
        package_manager: 'npm',
        install: 'npm ci',
        gates: { lint: 'node --check src/todo.js', typecheck: 'node --check src/todo.js', test: 'node --test' },
        risk_tiers: STARTER_RISK_TIERS,
      }),
    );
    const planScenario = join(sb.tmp, 'plan-scenario.json');
    writeFileSync(planScenario, `${JSON.stringify({ edits: [{ path: 'plan.md', content: PLAN_BODY }], costUsd: 1 })}\n`);

    const pass = preparePassHome({
      env: sb.env,
      parentHome: sb.home,
      parentCheckout,
      origin: ORIGIN,
      index: 0,
    });
    const subCheckout = join(sb.home, 'run-1', 'cache', 'sandbox', 'todo-app');
    expect(pass.checkout).toBe(subCheckout);
    expect(git(subCheckout, 'remote', 'get-url', 'origin')).toBe(ORIGIN);
    const written = parse(readFileSync(join(sb.home, 'run-1', 'repos', 'todo-app.yaml'), 'utf8')) as {
      match: { path: string };
      gates: { lint: string; test: string };
    };
    expect(written.match.path).toBe(subCheckout);
    expect(written.gates.test).toBe('node --test');
    expect(written.gates.lint).toBe('node --check src/todo.js');

    const previousHome = process.env.HOME;
    const previousFactoryHome = process.env.FACTORY_HOME;
    process.env.HOME = sb.tmp;
    process.env.FACTORY_HOME = pass.home;
    writeFileSync(join(sb.tmp, '.gitconfig'), '[user]\n\tname = example-dev\n\temail = dev@example.test\n');
    try {
      const deps = createFakeDeps();
      const source = createRecordingTicketSource({ tickets: { [TICKET_KEY]: TICKET } });
      const runtime = passRuntime(planScenario);
      const shared = {
        deps,
        source,
        runtime,
        probe: probe(),
        loadCatalog: catalogSpy().loadCatalog,
        cost: PASS_COST,
      };
      const planned = await runCapture(['plan', TICKET_KEY, '--json'], {
        cwd: pass.checkout,
        commands: { plan: createPlanCommand(shared) },
      });
      expect(planned.exitCode, planned.stderr).toBe(0);
      expect(parseEnvelope(planned).message).toBe('Planned APP-1 (run run_0001); it is awaiting_approval.');

      const approved = await runCapture(['dev-approve', TICKET_KEY, '--json'], { cwd: pass.checkout });
      expect(approved.exitCode, approved.stderr).toBe(0);
      expect(parseEnvelope(approved)).toMatchObject({ command: 'dev-approve', ok: true, exit_code: 0 });

      const host = createRecordingCodeHost({});
      host.allow('push');
      host.allow('openDraftPr');
      const ran = await runCapture(['run', TICKET_KEY, '--json'], {
        cwd: pass.checkout,
        commands: {
          run: createRunCommand({
            ...shared,
            installRun: () => Promise.resolve({ exitCode: 0 }),
            gateRun: () => Promise.resolve({ exitCode: 0, output: '', timedOut: false }),
            codeHost: host,
          }),
        },
      });
      expect(ran.exitCode, `${ran.stderr}\n${ran.stdout}`).toBe(0);
      expect(parseEnvelope(ran).data).toMatchObject({ status: 'passed', ticket: 'APP-1', branch: 'factory/APP-1-run_0001' });
      expect(host.calls.find((call) => call.method === 'push')?.args).toEqual({
        repo: 'example.invalid/sandbox',
        branch: 'factory/APP-1-run_0001',
        worktree: join(pass.home, 'cache', 'worktrees', 'todo-app', 'APP-1', 'run_0001'),
        remote: ORIGIN,
      });
      expect(host.calls.find((call) => call.method === 'openDraftPr')?.args).toMatchObject({
        base: 'main',
        title: 'APP-1: Example summary',
      });
    } finally {
      if (previousHome === undefined) delete process.env.HOME;
      else process.env.HOME = previousHome;
      if (previousFactoryHome === undefined) delete process.env.FACTORY_HOME;
      else process.env.FACTORY_HOME = previousFactoryHome;
    }
  });
});
