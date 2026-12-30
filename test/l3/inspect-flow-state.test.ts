import { afterEach, expect, test } from 'vitest';

import { createInspectCommand, openInspectServers } from '../../src/cli/inspect.js';
import { createPlanCommand } from '../../src/cli/plan.js';
import type { FlowStateJson } from '../../src/inspect/flow-state.js';
import { createRecordingTicketSource } from '../../src/ports/ticket-source.js';
import { PASS, query, RED, useFlowE, WRITE } from '../support/flow-e.js';
import { catalogSpy, probe } from '../support/preflight.js';

const { cli, deps, run } = useFlowE();
const FIX = { edits: [{ path: 'src/todos.ts', content: 'export {};\n' }], final: { json: { root_cause: 'The index was off by one.' } }, costUsd: 0 };

afterEach(async () => {
  for (const server of openInspectServers.splice(0)) {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  }
});

/** The flow state of the newest run, read over HTTP as the page does. */
async function flowState(): Promise<FlowStateJson> {
  if (openInspectServers.length === 0) {
    const served = await cli(['inspect'], { inspect: createInspectCommand({ deps: deps(), factoryVersion: '0.0.0-test' }) });
    expect(served.exitCode, served.stderr).toBe(0);
  }
  const address = openInspectServers[0]?.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;
  const runId = String(query('SELECT run_id FROM runs ORDER BY rowid DESC')[0]?.run_id);
  const answer = await fetch(`http://127.0.0.1:${port}/api/runs/${runId}`, { headers: { connection: 'close' } });
  const body = await answer.json() as { run: { flow_state: FlowStateJson } };
  return body.run.flow_state;
}

/** Every step as `id state`, in the order of the flow. */
const states = ({ steps }: FlowStateJson) => steps.map((step) => `${step.id} ${step.state}`);
const stepOf = ({ steps }: FlowStateJson, id: string) => steps.find((step) => step.id === id);

const PLANNED = ['route done', 'plan done', 'approval done'];
const LATER = ['review pending', 'verdict pending', 'review-fix pending', 'explore pending', 'draft-pr pending', 'passed pending', 'merge pending'];

test('a bug that does not reproduce stops at the red run, with the attempts and what to do next', async () => {
  await run({ write_repro: WRITE }, {});
  const flow = await flowState();

  expect(flow.phase).toBe('reproducing');
  expect(flow.current).toBe('red-run');
  expect(states(flow)).toEqual([
    ...PLANNED,
    'setup done',
    'write-repro done',
    'red-run stopped',
    'build pending',
    'gates pending',
    'fix pending',
    'verifiers pending',
    'verify-fix pending',
    ...LATER,
  ]);
  expect(stepOf(flow, 'write-repro')).toEqual({ id: 'write-repro', state: 'done', step: 'write_repro', attempt: 3, used: null, cap: null });
  expect(stepOf(flow, 'red-run')).toMatchObject({ used: 3, cap: 3 });
  expect(flow.stop).toEqual({
    status: 'cannot_reproduce',
    reason: 'the test did not fail',
    next: 'Add more information to FE-123: the exact steps, the data and the expected result. Abandon it with factory abandon FE-123, then start again with factory plan FE-123. factory plan FE-123 --replace does both.',
    exit_code: 1,
  });
});

test('a failed gate counts one fix while the gates run again, and a stopped verify-fix names resume', async () => {
  const live: FlowStateJson[] = [];
  await run({ write_repro: WRITE, build: FIX, 'fix-1': FIX }, async (command) => {
    if (command.startsWith('npx vitest')) return RED;
    if (command !== 'npm run lint') return PASS;
    live.push(await flowState());
    return live.length === 1 ? { ...PASS, exitCode: 1 } : PASS;
  });

  const [first, second] = live;
  expect(first).toMatchObject({ phase: 'gating', current: 'gates', stop: null });
  expect(first && stepOf(first, 'fix')).toEqual({ id: 'fix', state: 'pending', step: null, attempt: null, used: 0, cap: 2 });
  expect(second).toMatchObject({ phase: 'gating', current: 'gates', stop: null });
  expect(second && stepOf(second, 'gates')).toMatchObject({ state: 'running' });
  expect(second && stepOf(second, 'fix')).toEqual({ id: 'fix', state: 'done', step: 'fix-1', attempt: 1, used: 1, cap: 2 });

  const ended = await flowState();
  expect(ended).toMatchObject({ phase: 'verifying', current: 'verify-fix' });
  expect(states(ended)).toEqual([
    ...PLANNED,
    'setup done',
    'write-repro done',
    'red-run done',
    'build done',
    'gates done',
    'fix done',
    'verifiers failed',
    'verify-fix stopped',
    ...LATER,
  ]);
  expect(ended.stop).toEqual({ status: 'needs_human', reason: 'exit_nonzero', next: 'factory resume FE-123', exit_code: 1 });
});

test('a refused flow B run has the router decision and no further step', async () => {
  const plan = createPlanCommand({
    deps: deps(),
    source: createRecordingTicketSource({
      tickets: {
        'FE-200': {
          key: 'FE-200',
          summary: 'Example summary',
          description: '`src/todos.ts`',
          acceptanceCriteria: 'Example criteria',
          status: 'To Do',
          labels: ['flow-b'],
        },
      },
    }),
    runtime: () => {
      throw new Error('a refused run starts no worker');
    },
    model: 'test-model',
    probe: probe(),
    loadCatalog: catalogSpy().loadCatalog,
  });
  expect((await cli(['plan', 'FE-200'], { plan })).exitCode).toBe(2);

  expect(await flowState()).toEqual({
    phase: 'routing',
    current: 'route',
    steps: [{ id: 'route', state: 'stopped', step: null, attempt: null, used: null, cap: null }],
    stop: { status: 'refused', reason: 'Flow B is refused.', next: 'Split into smaller flow A tickets or remove the flow-b label', exit_code: 2 },
    route: {
      flow: 'B',
      tier: 'T1',
      size: 'S',
      clarity: 'clear',
      ui_involvement: 'none',
      contract_need: 'none',
      rule: 'label:flow-b+tier:T1',
      decision: 'refused',
      reason: 'Flow B is refused.',
      next: 'Split into smaller flow A tickets or remove the flow-b label',
      paths: ['src/todos.ts'],
    },
  });
});
