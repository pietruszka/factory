import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';

import { createApproveCommand } from '../../src/cli/approve.js';
import { createInspectCommand, openInspectServers } from '../../src/cli/inspect.js';
import { createPlanCommand, type PlanCommandOptions } from '../../src/cli/plan.js';
import { createRefineCommand } from '../../src/cli/refine.js';
import { createResumeCommand } from '../../src/cli/resume.js';
import { createRunCommand } from '../../src/cli/run.js';
import type { GateRunner } from '../../src/gates/gate.js';
import { createFakeBrowserDriver } from '../../src/ports/browser-session.js';
import { createRecordingCodeHost } from '../../src/ports/code-host.js';
import { createPosixProcessTable } from '../../src/ports/process-table.js';
import { createFakeSpawner, createPosixSpawner } from '../../src/ports/spawner.js';
import { createRecordingTicketSource } from '../../src/ports/ticket-source.js';
import { createFakeUiBrowser } from '../../src/ports/ui-browser.js';
import { runFolderPath } from '../../src/run-folder/path.js';
import type { StepRequest, WorkerRuntime } from '../../src/worker-runtime/types.js';
import { parseEnvelope } from '../support/cli-harness.js';
import { createFakeDeps } from '../support/fake-deps.js';
import { createFakeWorkerRuntime, type WorkerScenario } from '../support/fake-worker.js';
import { m3Box } from '../support/m3-exit.js';
import { catalogSpy, probe } from '../support/preflight.js';
import { git } from '../support/work-repo.js';

const WEEK_MS = 7 * 24 * 60 * 60_000;
const NEW_TEST = 'src/empty.test.ts::shows the empty text';
const PLAN = `---
allowed_paths:
  - src/App.tsx
  - src/empty.test.ts
deny_paths: []
ac_checks:
  - ac: 1
    test: "${NEW_TEST}"
  - ac: 2
    manual: "Open the page."
open_questions: []
---

# Goal

Show a text when the list is empty.
`;
const grill = (line: number, questions: unknown[]) => ({
  answers: [{ question: 'Where are todos kept?', answer: 'In one array in memory.', citations: [{ file: 'src/todos.ts', line }] }],
  defaults: [],
  questions,
  criteria: [
    { text: 'An empty list shows a text.', check: 'test', how: 'Render no todos and read the text.' },
    { text: 'The text is easy to read.', check: 'manual', how: 'Check the empty, loading and error states.' },
  ],
  risks: [],
  out_of_scope: [],
  ui: true,
});
const drawing = (label: string) => ({
  frames: [{ name: 'Empty list', width: 300, height: 200, fill: '#FFFFFF', children: [{ type: 'text', name: label, x: 10, y: 10, width: 100, height: 20, text: label }] }],
});
const QUESTION = { kind: 'ux', question: 'What does the empty list say?', recommended: 'No todos yet.' };
/** What each model step answers, one entry per start. Every step costs 100 tokens and 0.10 USD. */
const REPLIES: Array<[stepId: string, scenario: WorkerScenario]> = [
  ['grill', { final: { json: grill(999, [QUESTION]) } }],
  ['grill', { final: { json: grill(1, [QUESTION]) } }],
  ['mockup-v1', { final: { json: drawing('No todos yet.') } }],
  ['grill-v2', { final: { json: grill(1, []) } }],
  ['mockup-v2', { final: { json: drawing('Nothing here') } }],
  ['plan', { edits: [{ path: 'plan.md', content: PLAN }] }],
  ['write_tests', { edits: [{ path: 'src/empty.test.ts', content: '// the new test\n' }] }],
  ['build', { edits: [{ path: 'src/App.tsx', content: 'export const App = () => null;\n' }] }],
  ['review-1', { final: { json: { verdict: 'approve', criteria: [1, 2].map((ac) => ({ ac, status: 'met' })), findings: [] } } }],
  ['explore-1', { final: { json: { actions: [], verdicts: [1, 2].map((ac) => ({ ac, verdict: 'seen', note: '' })) } } }],
];
const JUNIT = '<testsuites><testsuite name="src/empty.test.ts"><testcase classname="src/empty.test.ts" name="shows the empty text"/></testsuite></testsuites>';

let box: ReturnType<typeof m3Box> | undefined;
afterEach(() => {
  box?.restore();
  box?.remove();
  box = undefined;
});

/** The to-do sample in a throwaway home, driven with the real commands. Fake worker, FigCraft server, gates, hosts, dev server and browser. */
async function arrange() {
  const deps = createFakeDeps();
  const host = createRecordingCodeHost({});
  const source = createRecordingTicketSource({
    tickets: {
      'TODO-9': { key: 'TODO-9', summary: 'Empty list', description: 'The list is blank when there are no todos.', acceptanceCriteria: 'It works well.', status: 'To Do' },
    },
  });
  const requests: StepRequest[] = [];
  const runtime = (): WorkerRuntime => {
    const processTable = createPosixProcessTable();
    const spawner = createPosixSpawner({ processTable, deps });
    const play = (scenario: WorkerScenario) => createFakeWorkerRuntime({ scenario, spawner, processTable, deps });
    return {
      ...play({}),
      start: (request) => {
        const reply = REPLIES[requests.length];
        requests.push(request);
        return play({ ...(reply?.[1] ?? { exitCode: 1 }), usage: { inputTokens: 90, outputTokens: 10 }, costUsd: 0.1 }).start(request);
      },
    };
  };
  const gateRun: GateRunner = (command, { cwd }) => {
    if (command.startsWith('npm test')) {
      mkdirSync(join(cwd, 'coverage'), { recursive: true });
      writeFileSync(join(cwd, 'coverage', 'junit.xml'), JUNIT);
    }
    return Promise.resolve({ exitCode: 0, output: '', timedOut: false });
  };
  const cost = { rateTable: {}, minutes: 45, expectedUsage: [] };
  const ui = { spawner: createFakeSpawner({ open: true }), browser: createFakeUiBrowser(), pages: createFakeBrowserDriver() };
  const options: PlanCommandOptions = { deps, source, runtime, probe: probe(), loadCatalog: catalogSpy().loadCatalog };
  const opened = m3Box({
    refine: createRefineCommand({ ...options, cost }),
    resume: createResumeCommand({ deps, cost, codeHost: host, runtime: runtime() }),
    plan: createPlanCommand(options),
    approve: createApproveCommand({ deps }),
    run: createRunCommand({ ...options, cost, codeHost: host, installRun: () => Promise.resolve({ exitCode: 0 }), gateRun, ui }),
    inspect: createInspectCommand({ deps, factoryVersion: '0.0.0-test' }),
  });
  box = opened;
  const home = join(opened.root, 'home');
  const checkout = join(home, 'cache', 'sandbox', 'todo-app');
  appendFileSync(join(home, 'config.yaml'), `\nfigcraft:\n  command: ${JSON.stringify(join(import.meta.dirname, '..', 'support', 'fake-figcraft-mcp.mjs'))}\n`);
  const factory = async (cwd: string, ...args: string[]) => {
    await opened.factory([...args, '--json'], cwd, opened.env);
    const ran = opened.runs.at(-1)!;
    return { exitCode: ran.exitCode, printed: ran.stdout + ran.stderr, envelope: parseEnvelope(ran) };
  };
  expect((await factory(home, 'dev-init', '--sample', 'todo-v0')).exitCode).toBe(0);
  git(checkout, 'remote', 'add', 'origin', 'https://example.invalid/example-org/sandbox.git');
  return { deps, host, source, requests, query: opened.query, factory: (...args: string[]) => factory(checkout, ...args) };
}

test('M8 exit: a vague UI ticket goes through flow C to a draft pull request', async () => {
  const { deps, host, source, requests, query, factory } = await arrange();
  const steps = () => requests.map(({ stepId }) => stepId);
  /** Everything a paused run could spend or leave running. */
  const spent = () => ({
    ...query('SELECT SUM(input_tokens) + SUM(output_tokens) AS tokens, ROUND(SUM(cost_usd), 2) AS usd FROM events')[0],
    open: query('SELECT pid FROM processes WHERE ended_at IS NULL').length,
  });

  // The builder's entry refuses the ticket and names flow C.
  expect(await factory('plan', 'TODO-9')).toMatchObject({ exitCode: 2, envelope: { next_command: 'factory refine TODO-9' } });
  expect(steps()).toEqual([]);

  // The invented citation goes back to the model, then the mockup is exported and the run pauses.
  const refined = await factory('refine', 'TODO-9');
  expect(refined.exitCode, refined.printed).toBe(0);
  expect(steps()).toEqual(['grill', 'grill', 'mockup-v1']);
  expect(requests[1]?.prompt).toContain('bad citations in decisions.md: src/todos.ts:999');
  const runId = String(query("SELECT run_id FROM runs WHERE status = 'awaiting_mockup_approval'")[0]?.run_id);
  const folder = join(runFolderPath(process.env, 'todo-app', 'TODO-9'), 'runs', runId);
  expect(readFileSync(join(folder, 'mockup', 'v1-1-empty-list.png'), 'utf8')).toBe('fake png');

  // A week of waiting, a refused plan and the inspector spend nothing.
  expect(spent()).toEqual({ tokens: 300, usd: 0.3, open: 0 });
  deps.advance(WEEK_MS);
  expect(await factory('plan', 'TODO-9')).toMatchObject({ exitCode: 2, envelope: { errors: [{ code: 'refinement_not_approved' }] } });
  expect((await factory('inspect')).exitCode).toBe(0);
  const server = openInspectServers.pop();
  const address = server?.address();
  const url = `http://127.0.0.1:${typeof address === 'object' ? address?.port : 0}/api/runs/${runId}/refinement`;
  const view = async (method = 'GET') => fetch(url, { method, headers: { connection: 'close' } });
  try {
    expect(await (await view()).json()).toMatchObject({
      refinement: { questions: [{ question: 'What does the empty list say?' }], mockup: { version_name: 'TODO-9 v1' }, approval: null },
    });
    expect((await view('POST')).status).toBe(405);
    expect(spent()).toEqual({ tokens: 300, usd: 0.3, open: 0 });
    expect(query("SELECT status FROM runs ORDER BY rowid")).toEqual([{ status: 'refused' }, { status: 'awaiting_mockup_approval' }]);

    // One revision, a second version and a second week.
    const changed = await factory('resume', 'TODO-9', '--changes', '--note', 'Say "Nothing here"');
    expect(changed.exitCode, changed.printed).toBe(0);
    expect(steps().slice(3)).toEqual(['grill-v2', 'mockup-v2']);
    expect(requests[4]?.prompt).toContain('Note: Say "Nothing here"');
    expect(spent()).toEqual({ tokens: 500, usd: 0.5, open: 0 });
    deps.advance(WEEK_MS);

    const approved = await factory('resume', 'TODO-9', '--approve');
    expect(approved, approved.printed).toMatchObject({ exitCode: 0, envelope: { next_command: 'factory plan TODO-9' } });
    expect(spent()).toEqual({ tokens: 500, usd: 0.5, open: 0 });
    expect(await (await view()).json()).toMatchObject({
      refinement: { questions: [], mockup: { version_name: 'TODO-9 v2' }, approval: { approver: 'user', client: 'cli' } },
    });
  } finally {
    server?.closeAllConnections();
    await new Promise((done) => server?.close(done));
  }
  // Flow C itself reaches no code host.
  expect(host.calls).toEqual([]);

  // The planner starts from the approved files, and the plan is built like any other.
  const planned = await factory('plan', 'TODO-9');
  expect(planned.exitCode, planned.printed).toBe(0);
  for (const path of ['decisions.md', 'refined-acs.md', 'mockup/v2-1-empty-list.png']) expect(requests[5]?.prompt).toContain(join(folder, path));
  expect(requests[5]?.prompt).not.toContain('v1-1-empty-list.png');
  expect((await factory('approve', 'TODO-9')).exitCode).toBe(0);
  host.allow('push');
  host.allow('openDraftPr');
  const built = await factory('run', 'TODO-9');
  expect(built.exitCode, built.printed).toBe(0);
  expect(steps()).toEqual(REPLIES.map(([stepId]) => stepId));
  expect(host.calls.map(({ method }) => method)).toEqual(['push', 'openDraftPr']);
  expect(query("SELECT flow, status FROM runs WHERE status <> 'refused' ORDER BY rowid")).toEqual([
    { flow: 'C', status: 'approved' },
    { flow: 'A', status: 'passed' },
  ]);

  // Zero Jira writes: every command only read the ticket (plan, refine, refused plan, plan, run).
  expect(source.calls).toEqual(Array.from({ length: 5 }, () => ({ method: 'fetchTicket', key: 'TODO-9' })));
}, 30_000);
