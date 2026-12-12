// @vitest-environment jsdom
import http from 'node:http';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { cleanup, render, screen } from '@testing-library/react';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { afterEach, expect, test, vi } from 'vitest';

import { createInspectCommand, openInspectServers } from '../../src/cli/inspect';
import { openEventLog, type EventLog } from '../../src/event-log/open';
import type { RunInput } from '../../src/event-log/schema';
import { createFakeProcessTable } from '../../src/ports/process-table';
import { runCapture } from '../support/cli-harness';
import { eventLogSandbox, runInput, track, type EventLogSandbox } from '../support/event-log';
import { cleanupStatusTest, pointEnvAt } from '../support/status';
import { createFakeDeps } from '../support/fake-deps';
import { click } from '../support/click';
import { text } from '../support/text';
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

async function see(id: string): Promise<string> {
  await screen.findByTestId(id);
  return text(id);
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

test('a passing gate shows the command, the exit code, the row, and the note', async () => {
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
  expect(await see(`gate-evidence.gate.${id}.exit`)).toBe('0');
  expect(await see(`gate-evidence.gate.${id}.row.gates.test`)).toBe('gates.test');
  expect(await see(`gate-evidence.gate.${id}.row.gates.test.note`)).toBe('exit 0');
  expect(await see(`gate-evidence.gate.${id}.count`)).toBe('1');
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

test('the map shows a shared path once', async () => {
  await openGates((log) => {
    log.appendEvent({
      run_id: RUN,
      type: 'frozen_tests',
      started_at: AT,
      status: 'ok',
      payload: { files: [{ path: 'src/list.test.ts', sha256: 'abc' }] },
    });
    const event = log.appendEvent({
      run_id: RUN,
      type: 'verifier',
      started_at: AT,
      status: 'ok',
      payload: { verifier: 'ac_check', status: 'pass' },
    });
    log.appendCheckRows(event.id, [{ gate: 'ac_check', item: 'src/list.test.ts', ok: true }]);
  });
  await screen.findByTestId('gate-evidence.map.src/list.test.ts');
  const nodes = screen.getAllByTestId('gate-evidence.map.src/list.test.ts');
  expect(nodes).toHaveLength(1);
  expect(nodes[0]?.textContent).toBe('src/list.test.ts');
});

test('a realistic ac_check row keeps the frozen path and the item', async () => {
  await openGates((log) => {
    log.appendEvent({
      run_id: RUN,
      type: 'frozen_tests',
      started_at: AT,
      status: 'ok',
      payload: { files: [{ path: 'src/list.test.ts', sha256: 'abc' }] },
    });
    const event = log.appendEvent({
      run_id: RUN,
      type: 'verifier',
      started_at: AT,
      status: 'ok',
      payload: { verifier: 'ac_check', status: 'pass' },
    });
    log.appendCheckRows(event.id, [{ gate: 'ac_check', item: 'ac-1', ok: true }]);
  });
  await screen.findByTestId('gate-evidence.map.ac-1');
  const path = screen.getAllByTestId('gate-evidence.map.src/list.test.ts');
  const item = screen.getAllByTestId('gate-evidence.map.ac-1');
  expect(path).toHaveLength(1);
  expect(path[0]?.textContent).toBe('src/list.test.ts');
  expect(item).toHaveLength(1);
  expect(item[0]?.textContent).toBe('ac-1');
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
  expect(await see(`gate-evidence.gate.${id}.count`)).toBe('0');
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
