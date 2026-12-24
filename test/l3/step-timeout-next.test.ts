import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { createRunCommand } from '../../src/cli/run.js';
import { createStatusCommand } from '../../src/cli/status.js';
import { renderModelsSectionYaml } from '../../src/config/models.js';
import type { RunInput } from '../../src/event-log/open.js';
import { readListView } from '../../src/inspect/list-view.js';
import { createRecordingCodeHost } from '../../src/ports/code-host.js';
import { createFakeProcessTable } from '../../src/ports/process-table.js';
import { createRecordingTicketSource } from '../../src/ports/ticket-source.js';
import type { StepRequest, WorkerRuntime } from '../../src/worker-runtime/types.js';
import { createWorktree } from '../../src/worktree/create.js';
import { parseEnvelope, runCapture } from '../support/cli-harness.js';
import { catalogSpy, probe } from '../support/preflight.js';
import { pointEnvAt } from '../support/resume.js';
import { childRecorded, cleanupRunStateTest, injectApproval, runStateFixture, type RunStateFixture } from '../support/run-state.js';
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
const ROUTE = {
  flow: 'A' as const,
  tier: 'T1' as const,
  size: 'S' as const,
  clarity: 'clear' as const,
  ui_involvement: 'none' as const,
  contract_need: 'none' as const,
  rule: 'example',
  decision: 'accept' as const,
  reason: 'example',
  next: 'factory run FE-123',
  paths: [] as string[],
};
const MINUTES_NEXT = 'factory resume FE-123 --minutes +15';
const CAP_NEXT = "factory resume FE-123 --minutes +15 --cap '+$2'";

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

function arrange(capUsd?: number): RunStateFixture {
  const run: Partial<RunInput> = capUsd === undefined ? {} : { cap_usd_effective: capUsd };
  const state = runStateFixture({ run });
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
  state.arrange('awaiting_approval');
  state.fx.log.appendEvent({ run_id: 'run-1', type: 'route', payload: ROUTE });
  return state;
}

async function hangRun(state: RunStateFixture, onBuild?: () => void) {
  const worker = state.scenarioRuntime('hang', (request) => {
    if (request.stepId === 'build') onBuild?.();
  });
  const requests: StepRequest[] = [];
  const runtime: WorkerRuntime = {
    id: worker.runtime.id,
    capabilities: () => worker.runtime.capabilities(),
    detectVersion: () => worker.runtime.detectVersion(),
    start: (request) => {
      requests.push(request);
      return worker.runtime.start(request);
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
  const pending = runCapture(['run', 'FE-123', '--json'], { cwd: state.fx.repo.path, commands: { run: command } });
  pending.catch(() => undefined);
  await Promise.race([pending, childRecorded(state)]);
  state.fx.deps.advance(15 * 60_000);
  return pending;
}

async function shownNext(state: RunStateFixture): Promise<{ status: string; list: string | null }> {
  const status = await runCapture(['status', 'FE-123'], {
    cwd: state.fx.repo.path,
    commands: { status: createStatusCommand({ deps: state.fx.deps, processTable: createFakeProcessTable() }) },
  });
  expect(status.exitCode, status.stderr).toBe(0);
  const view = await readListView({
    reader: state.fx.reader,
    env: state.fx.sb.env,
    nowMs: state.fx.deps.now(),
    nowIso: state.fx.deps.toIso(state.fx.deps.now()),
    processTable: createFakeProcessTable(),
  });
  return { status: status.stdout, list: view.runs.find((run) => run.ticket === 'FE-123')?.next ?? null };
}

describe('a step that hits its own time limit names the resume flags', () => {
  test('under the dollar cap, status and the list ask for minutes and not a cap raise', async () => {
    const state = arrange();

    const result = await hangRun(state);

    expect(result.exitCode, result.stderr).toBe(1);
    expect(parseEnvelope(result).errors[0]).toMatchObject({ code: 'build_stopped' });
    expect(state.status()).toBe('timeout');
    const shown = await shownNext(state);
    expect(shown.status).toContain(MINUTES_NEXT);
    expect(shown.status).not.toContain('--cap');
    expect(shown.list).toBe(MINUTES_NEXT);
  });

  test('at the dollar cap, status and the list ask for minutes and a cap raise', async () => {
    const state = arrange(5);

    const result = await hangRun(state, () => {
      state.fx.log.appendEvent({ run_id: 'run-1', type: 'usage', cost_usd: 5, usage_source: 'reported' });
    });

    expect(result.exitCode, result.stderr).toBe(1);
    expect(state.status()).toBe('timeout');
    const shown = await shownNext(state);
    expect(shown.status).toContain(CAP_NEXT);
    expect(shown.list).toBe(CAP_NEXT);
  });
});
