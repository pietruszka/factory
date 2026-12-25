import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { createRunCommand } from '../../src/cli/run.js';
import { createStatusCommand } from '../../src/cli/status.js';
import { renderModelsSectionYaml } from '../../src/config/models.js';
import { createFakeProcessTable } from '../../src/ports/process-table.js';
import { createRecordingCodeHost } from '../../src/ports/code-host.js';
import { createRecordingTicketSource } from '../../src/ports/ticket-source.js';
import { transition } from '../../src/run-state/transition.js';
import type { StepRequest, WorkerRuntime } from '../../src/worker-runtime/types.js';
import { createWorktree } from '../../src/worktree/create.js';
import { parseEnvelope, runCapture } from '../support/cli-harness.js';
import { MINUTE_MS } from '../support/cost.js';
import { catalogSpy, probe } from '../support/preflight.js';
import { pointEnvAt } from '../support/resume.js';
import { cleanupRunStateTest, injectApproval, runStateFixture, type RunStateFixture } from '../support/run-state.js';
import { git, gitSucceeds } from '../support/work-repo.js';

const PLAN_BODY =
  '---\nallowed_paths:\n  - src/todos.ts\n  - src/app.ts\n  - src/new-file.ts\n  - src/wide.txt\ndeny_paths: []\nac_checks:\n  - ac: 1\n    manual: "checked by hand"\n  - ac: 2\n    manual: "checked by hand"\nopen_questions: []\n---\n\n# Plan\n\nExample plan.\n';
const PACK = '{"criteria":[{"ac":1,"text":"Example criteria"}],"protected_globs":[]}\n';
const STORED_DIGEST = '681db3c98a256778211c5b3f18336dfc4f182b05ebd573df3040f4282a1a2ac5';
const STORED_TICKET = {
  key: 'FE-123',
  summary: 'Example summary',
  description: 'Example description.',
  acceptanceCriteria: 'Given a run folder, intake writes ticket.json.',
  status: 'To Do',
  labels: ['flow-a'],
};
const COST = { rateTable: {}, minutes: 30, expectedUsage: [] as const };
const REVIEW_STEPS = ['review-1', 'review-2', 'review-3'];
const WAIT_MS = 183 * MINUTE_MS;

let previousFactoryHome: string | undefined;
let previousHome: string | undefined;

beforeEach(() => {
  previousFactoryHome = process.env.FACTORY_HOME;
  previousHome = process.env.HOME;
});

afterEach(async () => {
  if (previousFactoryHome === undefined) delete process.env.FACTORY_HOME;
  else process.env.FACTORY_HOME = previousFactoryHome;
  if (previousHome === undefined) delete process.env.HOME;
  else process.env.HOME = previousHome;
  await cleanupRunStateTest();
});

/** Approved plan ready for `factory run`, with real `run_status` events into `awaiting_approval`. */
function arrange(): RunStateFixture {
  const state = runStateFixture();
  pointEnvAt(state);
  writeFileSync(join(state.fx.repo.path, 'package-lock.json'), '');
  writeFileSync(
    join(state.fx.repo.path, 'package.json'),
    `${JSON.stringify({ name: 'example-frontend', private: true, scripts: { lint: 'eslint .', typecheck: 'tsc --noEmit', test: 'vitest run' } }, null, 2)}\n`,
  );
  appendFileSync(join(state.fx.sb.home, 'repos', 'example-frontend.yaml'), 'gates_cwd: .\n');
  appendFileSync(join(state.fx.sb.home, 'config.yaml'), `\n${renderModelsSectionYaml()}\n`);
  writeFileSync(join(state.runFolder, 'runs', 'run-1', 'plan.md'), PLAN_BODY);
  mkdirSync(join(state.runFolder, 'runs', 'run-1', 'context'), { recursive: true });
  writeFileSync(join(state.runFolder, 'runs', 'run-1', 'context', 'pack.json'), PACK);
  writeFileSync(
    join(state.runFolder, 'runs', 'run-1', 'ticket.json'),
    `${JSON.stringify({ ticket: STORED_TICKET, hash: { algorithm: 'sha256', digest: STORED_DIGEST } }, null, 2)}\n`,
  );
  injectApproval(state);
  createWorktree(state.fx.options());
  transition(state.context, 'run-1', 'routing');
  transition(state.context, 'run-1', 'planning');
  transition(state.context, 'run-1', 'awaiting_approval');
  state.fx.log.appendEvent({
    run_id: 'run-1',
    type: 'route',
    payload: {
      flow: 'A',
      tier: 'T1',
      size: 'S',
      clarity: 'clear',
      ui_involvement: 'none',
      contract_need: 'none',
      rule: 'example',
      decision: 'accept',
      reason: 'example',
      next: 'factory approve FE-123',
      paths: [],
    },
  });
  return state;
}

async function runBuild(state: RunStateFixture, onBuild?: () => void) {
  const worker = state.scenarioRuntime('build-edit', (request) => {
    if (request.stepId === 'build') onBuild?.();
  });
  const reviewer = state.scenarioRuntime('review-approve');
  const requests: StepRequest[] = [];
  const runtime: WorkerRuntime = {
    id: worker.runtime.id,
    capabilities: () => worker.runtime.capabilities(),
    detectVersion: () => worker.runtime.detectVersion(),
    start: (request) => {
      requests.push(request);
      return (REVIEW_STEPS.includes(request.stepId) ? reviewer : worker).runtime.start(request);
    },
  };
  writeFileSync(join(state.fx.sb.tmp, '.gitconfig'), '[user]\n\tname = example-dev\n\temail = dev@example.test\n');
  if (!gitSucceeds(state.fx.repo.path, 'remote', 'get-url', 'origin')) {
    git(state.fx.repo.path, 'remote', 'add', 'origin', 'https://example.invalid/example-org/example-frontend.git');
  }
  const codeHost = createRecordingCodeHost({});
  codeHost.allow('push');
  codeHost.allow('openDraftPr');
  const command = createRunCommand({
    codeHost,
    deps: state.fx.deps,
    source: createRecordingTicketSource({ tickets: { 'FE-123': STORED_TICKET } }),
    runtime: () => runtime,
    probe: probe(),
    loadCatalog: catalogSpy().loadCatalog,
    installRun: () => Promise.resolve({ exitCode: 0 }),
    gateRun: () => Promise.resolve({ exitCode: 0, output: '', timedOut: false }),
    cost: COST,
  });
  const result = await runCapture(['run', 'FE-123', '--json'], { cwd: state.fx.repo.path, commands: { run: command } });
  return { result, requests };
}

describe('approval wait does not burn the flow minutes cap', () => {
  test('factory run after 183 minutes awaiting_approval starts the builder and does not timeout', async () => {
    const state = arrange();
    state.fx.deps.advance(WAIT_MS);

    const { result, requests } = await runBuild(state);

    expect(result.exitCode, result.stderr).toBe(0);
    expect(parseEnvelope(result).ok).toBe(true);
    expect(state.status()).not.toBe('timeout');
    expect(requests.some((request) => request.stepId === 'build')).toBe(true);
  });

  test('a building timeout after the wait names minutes and says dollars do not extend minutes', async () => {
    const state = arrange();
    state.fx.deps.advance(WAIT_MS);

    const { result } = await runBuild(state, () => {
      state.fx.deps.advance(31 * MINUTE_MS);
    });

    expect(result.exitCode, result.stderr).toBe(1);
    expect(state.status()).toBe('timeout');
    const stop = state.rows("SELECT payload_json FROM events WHERE type = 'run_stop' AND status = 'timeout' ORDER BY id").at(-1);
    const next = JSON.parse(String(stop?.payload_json)).next as string;
    expect(next).toContain('factory resume FE-123 --minutes +15');
    expect(next).toContain('Dollars do not extend minutes');
    expect(next).not.toContain('--cap');

    const status = await runCapture(['status', 'FE-123'], {
      cwd: state.fx.repo.path,
      commands: { status: createStatusCommand({ deps: state.fx.deps, processTable: createFakeProcessTable() }) },
    });
    expect(status.exitCode, status.stderr).toBe(0);
    expect(status.stdout).toContain('factory resume FE-123 --minutes +15');
    expect(status.stdout).toContain('Dollars do not extend minutes');
    expect(status.stdout).not.toContain('--cap');
  });
});
