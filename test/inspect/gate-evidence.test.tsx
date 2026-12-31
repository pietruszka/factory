// @vitest-environment jsdom
import http from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, render, screen } from '@testing-library/react';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { afterEach, expect, test, vi } from 'vitest';

import { createInspectCommand, openInspectServers } from '../../src/cli/inspect';
import { openEventLog, type EventLog } from '../../src/event-log/open';
import type { RunInput } from '../../src/event-log/schema';
import { createFakeProcessTable } from '../../src/ports/process-table';
import { createRunFolder } from '../../src/run-folder/create.js';
import { approvalHash } from '../../src/run-folder/progress.js';
import { runCapture } from '../support/cli-harness';
import { eventLogSandbox, runInput, track, type EventLogSandbox } from '../support/event-log';
import { cleanupStatusTest, pointEnvAt } from '../support/status';
import { createFakeDeps } from '../support/fake-deps';
import { click } from '../support/click';
import { see, text } from '../support/text';
import { routes } from '../../ui/routes';

const REPO = 'example-frontend';
const TICKET = 'FE-123';
const RUN = 'run-1';
const AT = '2026-12-01T00:01:00.000Z';
const GATE_LOG = 'evidence/gates/test-1.log';

interface GateBody {
  gates: Array<{ id: number | null }>;
  verifiers: Array<{ id: number | null }>;
}

interface AcItem {
  ac: number;
  text: string;
  check: string | null;
  path: string | null;
  manual: boolean;
  result: string;
  note: string | null;
}

interface MapBody {
  ac_map: AcItem[];
  gaps: string[];
}

const PLAN_ONE = [
  '---',
  'allowed_paths:',
  '  - src/list.ts',
  'deny_paths: []',
  'ac_checks:',
  '  - ac: 1',
  '    test: "src/list.test.ts::shows empty message"',
  'open_questions: []',
  '---',
  '',
  '# Goal',
  '',
  'Show an empty message.',
  '',
].join('\n');

const PLAN_TWO = [
  '---',
  'allowed_paths:',
  '  - src/list.ts',
  'deny_paths: []',
  'ac_checks:',
  '  - ac: 1',
  '    test: "src/list.test.ts::shows empty message"',
  '  - ac: 2',
  '    test: "src/clear.test.ts::clears"',
  'open_questions: []',
  '---',
  '',
  '# Goal',
  '',
  'Show an empty message.',
  '',
].join('\n');

const PLAN_MANUAL = [
  '---',
  'allowed_paths:',
  '  - src/list.ts',
  'deny_paths: []',
  'ac_checks:',
  '  - ac: 3',
  '    manual: "look at the screen"',
  'open_questions: []',
  '---',
  '',
  '# Goal',
  '',
  'Show an empty message.',
  '',
].join('\n');

function packJson(criteria: ReadonlyArray<{ ac: number; text: string }>): string {
  return `${JSON.stringify({ criteria, protected_globs: [] })}\n`;
}

function writeRunFiles(sb: EventLogSandbox, files: { plan?: string; pack?: string }): void {
  const folder = createRunFolder({ env: sb.env, repo: REPO, ticket: TICKET });
  const scoped = join(folder, 'runs', RUN);
  mkdirSync(join(scoped, 'context'), { recursive: true });
  if (files.plan !== undefined) writeFileSync(join(scoped, 'plan.md'), files.plan);
  if (files.pack !== undefined) writeFileSync(join(scoped, 'context', 'pack.json'), files.pack);
}

function approvePlan(log: EventLog, markdown: string): void {
  log.appendApproval({
    run_id: RUN,
    plan_hash: approvalHash(markdown),
    approver: 'user',
    client: 'cli',
    approved_at: AT,
  });
}

function acCheck(log: EventLog, rows: Array<{ item: string; ok: boolean; note?: string }>): void {
  const event = log.appendEvent({
    run_id: RUN,
    type: 'verifier',
    started_at: AT,
    status: rows.every((row) => row.ok) ? 'ok' : 'failed',
    payload: { verifier: 'ac_check', status: rows.every((row) => row.ok) ? 'pass' : 'fail' },
  });
  log.appendCheckRows(event.id, rows.map((row) => (
    row.note === undefined
      ? { gate: 'ac_check', item: row.item, ok: row.ok }
      : { gate: 'ac_check', item: row.item, ok: row.ok, note: row.note }
  )));
}

const methods: string[] = [];

afterEach(async () => {
  cleanup();
  methods.splice(0);
  vi.unstubAllGlobals();
  window.history.pushState({}, '', '/');
  await Promise.all(openInspectServers.splice(0).map((server) => new Promise<void>((done) => server.close(() => done()))));
  cleanupStatusTest();
});

function home(): EventLogSandbox {
  const sb = eventLogSandbox();
  pointEnvAt(sb);
  return sb;
}

function openLog(sb: EventLogSandbox): EventLog {
  return track(openEventLog({ env: sb.env, deps: createFakeDeps({ start: Date.parse(AT) }) }));
}

function listenInfo(server: Server): AddressInfo {
  const info = server.address();
  if (info === null || typeof info === 'string') throw new Error('server has no address');
  return info;
}

async function start(): Promise<number> {
  const run = await runCapture(['inspect'], {
    commands: { inspect: createInspectCommand({ processTable: createFakeProcessTable() }) },
  });
  expect(run.exitCode, run.stderr).toBe(0);
  const server = openInspectServers[0];
  if (!server) throw new Error('inspect did not listen');
  return listenInfo(server).port;
}

function httpGet(port: number, path: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, method: 'GET', path }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown);
        } catch (error) {
          reject(error);
        }
      });
    });
    req.on('error', reject);
    req.end();
  });
}

function stubServer(port: number): void {
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw, 'http://127.0.0.1');
    const method = init?.method ?? (typeof input === 'string' || input instanceof URL ? 'GET' : input.method);
    methods.push(method);
    return httpGet(port, `${url.pathname}${url.search}`).then((body) => ({ ok: true, json: () => Promise.resolve(body) }));
  });
}

async function show(port: number): Promise<void> {
  window.history.pushState({}, '', `/runs/${RUN}`);
  stubServer(port);
  render(<RouterProvider router={createBrowserRouter(routes)} />);
  await screen.findByTestId('run-detail.header.title');
  click('run-detail.tabs.gates');
}

function insertRun(log: EventLog, fields: Partial<RunInput> = {}): void {
  log.insertRun(runInput({
    run_id: RUN,
    flow: 'A',
    status: 'passed',
    repo: REPO,
    ticket: TICKET,
    started_at: AT,
    ended_at: '2026-12-01T00:02:00.000Z',
    ...fields,
  }));
}

async function fetchMap(
  fields: Partial<RunInput>,
  setup: (log: EventLog, sb: EventLogSandbox) => void,
  options: { show?: boolean } = {},
): Promise<MapBody> {
  const sb = home();
  const log = openLog(sb);
  insertRun(log, fields);
  setup(log, sb);
  log.close();
  const port = await start();
  const body = await httpGet(port, `/api/runs/${RUN}/gates`) as MapBody;
  if (options.show === true) await show(port);
  return body;
}

async function openGates(setup: (log: EventLog) => void): Promise<GateBody> {
  const sb = home();
  const log = openLog(sb);
  insertRun(log);
  setup(log);
  log.close();
  const port = await start();
  const body = await httpGet(port, `/api/runs/${RUN}/gates`) as GateBody;
  await show(port);
  return body;
}

function gateId(body: GateBody): string {
  const id = body.gates[0]?.id;
  if (id === null || id === undefined) throw new Error('gate id');
  return String(id);
}

function verifierId(body: GateBody): string {
  const id = body.verifiers[0]?.id;
  if (id === null || id === undefined) throw new Error('verifier id');
  return String(id);
}

test('a passing gate shows the command, the row, and the note', async () => {
  const body = await openGates((log) => {
    const event = log.appendEvent({
      run_id: RUN,
      type: 'gate',
      started_at: AT,
      status: 'ok',
      payload: { command: 'npm test', exit_code: 0, timed_out: false, log_path: GATE_LOG },
    });
    log.appendCheckRows(event.id, [{ gate: 'test', item: 'gates.test', ok: true, note: 'exit 0' }]);
  });
  const id = gateId(body);
  expect(await see(`gate-evidence.gate.${id}.command`)).toBe('npm test');
  expect(await see(`gate-evidence.gate.${id}.row.gates.test`)).toBe('gates.test');
  expect(await see(`gate-evidence.gate.${id}.row.gates.test.note`)).toBe('exit 0');
  expect(await see(`gate-evidence.gate.${id}.state`)).toBe('pass');
});

test('a verifier that inspected nothing says inspected_nothing', async () => {
  const body = await openGates((log) => {
    log.appendEvent({
      run_id: RUN,
      type: 'verifier',
      started_at: AT,
      status: 'failed',
      payload: { verifier: 'plan_conformance', status: 'inspected_nothing' },
    });
  });
  const id = verifierId(body);
  expect(await see(`gate-evidence.verifier.${id}.state`)).toBe('inspected_nothing');
  expect(await see(`gate-evidence.verifier.${id}.count`)).toBe('0');
  expect(await see(`gate-evidence.verifier.${id}.name`)).toBe('plan_conformance');
});

test('a gate that failed and passed after a fix shows under two rounds, the newest and the failures first', async () => {
  const body = await openGates((log) => {
    const gate = (name: string, ok: boolean, seconds: number): void => {
      const event = log.appendEvent({
        run_id: RUN,
        type: 'gate',
        started_at: AT,
        ended_at: new Date(Date.parse(AT) + seconds * 1000).toISOString(),
        status: ok ? 'ok' : 'failed',
        payload: { command: `npm run ${name}`, exit_code: ok ? 0 : 1, timed_out: false, log_path: GATE_LOG },
      });
      log.appendCheckRows(event.id, [{ gate: name, item: `gates.${name}`, ok, note: ok ? 'exit 0' : 'exit 1' }]);
    };
    gate('lint', true, 4);
    gate('test', false, 18);
    gate('lint', true, 3);
    gate('test', true, 9);
  });
  const [lint1, test1, lint2, test2] = body.gates.map((gate) => `gate-evidence.gate.${gate.id}`);
  expect(await see('gate-evidence.gates.round.2')).toBe('Round 2 \u00b7 latest \u00b7 passed');
  expect(text('gate-evidence.gates.round.1')).toBe('Round 1 \u00b7 1 not passed');
  const order = screen.getAllByTestId(/^gate-evidence\.gate\.\d+\.state$/).map((node) => node.dataset.testid);
  expect(order).toEqual([lint2, test2, test1, lint1].map((id) => `${id}.state`));
  expect(text(`${test1}.duration`)).toBe('18s');
});

test('a failed row is a failed check', async () => {
  const body = await openGates((log) => {
    const event = log.appendEvent({
      run_id: RUN,
      type: 'gate',
      started_at: AT,
      status: 'failed',
      payload: { command: 'npm test', exit_code: 1, timed_out: false, log_path: GATE_LOG },
    });
    log.appendCheckRows(event.id, [{ gate: 'test', item: 'gates.test', ok: false, note: 'exit 1' }]);
  });
  const id = gateId(body);
  const stateId = `gate-evidence.gate.${id}.state`;
  expect(await see(stateId)).toBe('failed check');
  expect(await see(`gate-evidence.gate.${id}.row.gates.test.note`)).toBe('exit 1');
  expect(text(stateId)).not.toBe('inspected_nothing');
  expect(screen.queryByText('inspected_nothing')).toBeNull();
});

test('a gate with no rows is inspected_nothing', async () => {
  const body = await openGates((log) => {
    log.appendEvent({
      run_id: RUN,
      type: 'gate',
      started_at: AT,
      status: 'failed',
      payload: { command: 'npm test', exit_code: 0, timed_out: false, log_path: GATE_LOG },
    });
  });
  const id = gateId(body);
  expect(await see(`gate-evidence.gate.${id}.state`)).toBe('inspected_nothing');
  expect(screen.queryByTestId(`gate-evidence.gate.${id}.count`)).toBeNull();
});

test('the gate view controls do not submit a write', async () => {
  const body = await openGates((log) => {
    const event = log.appendEvent({
      run_id: RUN,
      type: 'gate',
      started_at: AT,
      status: 'ok',
      payload: { command: 'npm test', exit_code: 0, timed_out: false, log_path: GATE_LOG },
    });
    log.appendCheckRows(event.id, [{ gate: 'test', item: 'gates.test', ok: true, note: 'exit 0' }]);
  });
  expect(await see(`gate-evidence.gate.${gateId(body)}.command`)).toBe('npm test');
  for (const name of ['Approve', 'Kill', 'Stop', 'Save', 'Revise', 'Resume']) {
    expect(screen.queryByRole('button', { name })).toBeNull();
  }
  expect(screen.queryByRole('form')).toBeNull();
  for (const control of screen.getAllByRole('button')) {
    expect(control.getAttribute('type')).toBe('button');
    expect(control.getAttribute('formaction')).toBeNull();
  }
  expect(document.querySelector('[formaction]')).toBeNull();
  expect(methods.every((method) => method === 'GET')).toBe(true);
});

test('GET /api/runs/run-1/gates returns the paired ac_map item', async () => {
  const body = await fetchMap({ status: 'verifying' }, (log, sb) => {
    writeRunFiles(sb, { plan: PLAN_ONE, pack: packJson([{ ac: 1, text: 'Message when a filter is empty' }]) });
    approvePlan(log, PLAN_ONE);
    acCheck(log, [{ item: 'ac-1', ok: true }]);
  }, { show: true });
  expect(body.ac_map).toEqual([{
    ac: 1,
    text: 'Message when a filter is empty',
    check: 'src/list.test.ts::shows empty message',
    path: 'src/list.test.ts',
    manual: false,
    result: 'pass',
    note: null,
  }]);
  expect(body.gaps).toEqual([]);
  expect(await see('gate-evidence.map.ac-1')).toBe('AC-1');
  expect(text('gate-evidence.map.ac-1.text')).toBe('Message when a filter is empty');
  expect(text('gate-evidence.map.ac-1.check')).toBe('src/list.test.ts::shows empty message');
});

test('the ac map shows the full test name and pass', async () => {
  await fetchMap({ status: 'verifying' }, (log, sb) => {
    writeRunFiles(sb, { plan: PLAN_ONE, pack: packJson([{ ac: 1, text: 'Message when a filter is empty' }]) });
    approvePlan(log, PLAN_ONE);
    acCheck(log, [{ item: 'ac-1', ok: true }]);
  }, { show: true });
  expect(await see('gate-evidence.map.ac-1.check')).toBe('src/list.test.ts::shows empty message');
  expect(text('gate-evidence.map.ac-1.result')).toBe('pass');
});

test('a missing named test is fail with the note', async () => {
  await fetchMap({ status: 'verifying' }, (log, sb) => {
    writeRunFiles(sb, { plan: PLAN_ONE, pack: packJson([{ ac: 1, text: 'Message when a filter is empty' }]) });
    approvePlan(log, PLAN_ONE);
    acCheck(log, [{ item: 'ac-1', ok: false, note: 'src/list.test.ts::shows empty message is not in the test report' }]);
  }, { show: true });
  expect(await see('gate-evidence.map.ac-1.result')).toBe('fail');
  expect(text('gate-evidence.map.ac-1.note')).toBe('src/list.test.ts::shows empty message is not in the test report');
});

test('the ac map shows not verified per test', async () => {
  await fetchMap({ status: 'verifying' }, (log, sb) => {
    writeRunFiles(sb, { plan: PLAN_ONE, pack: packJson([{ ac: 1, text: 'Message when a filter is empty' }]) });
    approvePlan(log, PLAN_ONE);
    acCheck(log, [{ item: 'ac-1', ok: false, note: 'not verified per test: no test report' }]);
  }, { show: true });
  expect(await see('gate-evidence.map.ac-1.result')).toBe('not verified per test');
  expect(text('gate-evidence.map.ac-1.note')).toBe('not verified per test: no test report');
});

test('a skipped per-test row leaves the gate word pass', async () => {
  const body = await openGates((log) => {
    const event = log.appendEvent({
      run_id: RUN,
      type: 'gate',
      started_at: AT,
      status: 'ok',
      payload: { command: 'npm test', exit_code: 0, timed_out: false, log_path: GATE_LOG },
    });
    log.appendCheckRows(event.id, [
      { gate: 'test', item: 'gates.test', ok: true, note: 'exit 0' },
      { gate: 'test', item: 'test/a.test.ts::adds an item', ok: false, note: 'skipped' },
    ]);
  });
  expect(await see(`gate-evidence.gate.${gateId(body)}.state`)).toBe('pass');
});

test('an ac_check row for AC-1 and none for AC-2 shows pass and no row', async () => {
  await fetchMap({ status: 'verifying' }, (log, sb) => {
    writeRunFiles(sb, {
      plan: PLAN_TWO,
      pack: packJson([
        { ac: 1, text: 'Message when a filter is empty' },
        { ac: 2, text: 'Clear the filter' },
      ]),
    });
    approvePlan(log, PLAN_TWO);
    acCheck(log, [{ item: 'ac-1', ok: true }]);
  }, { show: true });
  expect(await see('gate-evidence.map.ac-1.result')).toBe('pass');
  expect(text('gate-evidence.map.ac-2.result')).toBe('no row');
});

test('a failed ac_check shows fail and the note', async () => {
  await fetchMap({ status: 'verifying' }, (log, sb) => {
    writeRunFiles(sb, { plan: PLAN_ONE, pack: packJson([{ ac: 1, text: 'Message when a filter is empty' }]) });
    approvePlan(log, PLAN_ONE);
    acCheck(log, [{ item: 'ac-1', ok: false, note: 'src/list.test.ts changed since it was frozen' }]);
  }, { show: true });
  expect(await see('gate-evidence.map.ac-1.result')).toBe('fail');
  expect(text('gate-evidence.map.ac-1.note')).toBe('src/list.test.ts changed since it was frozen');
});

test('a manual ac_checks entry is manual on ac_map', async () => {
  const body = await fetchMap({ status: 'verifying' }, (log, sb) => {
    writeRunFiles(sb, {
      plan: PLAN_MANUAL,
      pack: packJson([{ ac: 3, text: 'Matches the approved mockup' }]),
    });
    approvePlan(log, PLAN_MANUAL);
    acCheck(log, [{ item: 'ac-3', ok: true, note: 'manual check' }]);
  }, { show: true });
  expect(body.ac_map).toEqual([{
    ac: 3,
    text: 'Matches the approved mockup',
    check: 'look at the screen',
    path: null,
    manual: true,
    result: 'manual',
    note: null,
  }]);
  expect(body.gaps).toEqual([]);
  expect(await see('gate-evidence.map.ac-3.check')).toBe('manual');
  expect(text('gate-evidence.map.ac-3.result')).toBe('manual');
  expect(screen.queryByTestId('gate-evidence.map.ac-3.note')).toBeNull();
});

test('a run still in building shows not run yet', async () => {
  await fetchMap({ status: 'building' }, (log, sb) => {
    writeRunFiles(sb, {
      plan: PLAN_TWO,
      pack: packJson([
        { ac: 1, text: 'Message when a filter is empty' },
        { ac: 2, text: 'Clear the filter' },
      ]),
    });
    approvePlan(log, PLAN_TWO);
    acCheck(log, [{ item: 'ac-1', ok: true }]);
  }, { show: true });
  expect(await see('gate-evidence.map.ac-1.result')).toBe('not run yet');
  expect(text('gate-evidence.map.ac-2.result')).toBe('not run yet');
});

test('a plan.md hash that differs from the approved plan_hash is a hash mismatch with no pairing', async () => {
  const body = await fetchMap({ status: 'verifying' }, (log, sb) => {
    writeRunFiles(sb, { plan: PLAN_ONE, pack: packJson([{ ac: 1, text: 'Message when a filter is empty' }]) });
    approvePlan(log, PLAN_ONE);
    writeRunFiles(sb, { plan: `${PLAN_ONE}Changed.\n` });
    acCheck(log, [{ item: 'ac-1', ok: true }]);
  }, { show: true });
  expect(body.gaps).toEqual(['hash mismatch']);
  expect(body.ac_map).toEqual([{
    ac: 1,
    text: 'Message when a filter is empty',
    check: null,
    path: null,
    manual: false,
    result: 'pass',
    note: null,
  }]);
  expect(await see('gate-evidence.map.gap')).toBe('hash mismatch');
  expect(text('gate-evidence.map.ac-1.text')).toBe('Message when a filter is empty');
  expect(text('gate-evidence.map.ac-1.check')).toBe('\u2013');
  expect(screen.queryByText('src/list.test.ts')).toBeNull();
});

test('the footer counts the latest ac_check round and the unique frozen paths', async () => {
  await fetchMap({}, (log) => {
    log.appendEvent({
      run_id: RUN,
      type: 'frozen_tests',
      started_at: AT,
      status: 'ok',
      payload: {
        files: [
          { path: 'src/list.test.ts', sha256: 'abc' },
          { path: 'src/clear.test.ts', sha256: 'def' },
        ],
      },
    });
    log.appendEvent({
      run_id: RUN,
      type: 'frozen_tests',
      started_at: AT,
      status: 'ok',
      payload: { files: [{ path: 'src/list.test.ts', sha256: 'abc' }] },
    });
    acCheck(log, [{ item: 'ac-9', ok: true }]);
    acCheck(log, [
      { item: 'ac-1', ok: true },
      { item: 'ac-2', ok: false, note: 'src/list.test.ts changed since it was frozen' },
    ]);
  }, { show: true });
  expect(await see('gate-evidence.map.footer')).toBe('2 ac_check rows \u00b7 2 frozen tests');
});

test('a run with no plan.md and no pack.json names both gaps', async () => {
  const body = await fetchMap({}, () => {});
  expect(body.gaps).toEqual(['plan.md missing', 'pack.json missing']);
  expect(body.ac_map).toEqual([]);
});

test('a run with a pack and no plan.md names plan.md missing', async () => {
  const body = await fetchMap({}, (_log, sb) => {
    writeRunFiles(sb, { pack: packJson([{ ac: 1, text: 'Message when a filter is empty' }]) });
  });
  expect(body.gaps).toEqual(['plan.md missing']);
  expect(body.ac_map).toEqual([]);
});

test('a run with a plan and no pack.json names pack.json missing', async () => {
  const body = await fetchMap({}, (_log, sb) => {
    writeRunFiles(sb, { plan: PLAN_ONE });
  });
  expect(body.gaps).toEqual(['pack.json missing']);
  expect(body.ac_map).toEqual([]);
});
