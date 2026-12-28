import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, expect, test } from 'vitest';

import { createInspectCommand, openInspectServers } from '../../src/cli/inspect.js';
import { createRefineCommand } from '../../src/cli/refine.js';
import { createResumeCommand } from '../../src/cli/resume.js';
import { renderModelsSectionYaml } from '../../src/config/models.js';
import { createPosixProcessTable } from '../../src/ports/process-table.js';
import { createPosixSpawner } from '../../src/ports/spawner.js';
import { createRecordingTicketSource } from '../../src/ports/ticket-source.js';
import { runFolderPath } from '../../src/run-folder/path.js';
import type { WorkerRuntime } from '../../src/worker-runtime/types.js';
import { runCapture } from '../support/cli-harness.js';
import { openRaw } from '../support/event-log.js';
import { createFakeDeps } from '../support/fake-deps.js';
import { createFakeWorkerRuntime } from '../support/fake-worker.js';
import { pngOf } from '../support/png.js';
import { catalogSpy, probe } from '../support/preflight.js';

const FAKE_FIGCRAFT = join(import.meta.dirname, '..', 'support', 'fake-figcraft-mcp.mjs');
const STATES = 'Check the empty, loading and error states.';

const grill = (line: number, answer = 'In one array in memory.') => ({
  answers: [{ question: 'Where are todos kept?', answer, citations: [{ file: 'src/todos.ts', line }] }],
  defaults: [{ question: 'How is the empty text styled?', choice: 'Like the other plain text.', undo: 'Change one class.', citations: [{ file: 'src/todos.ts', line: 2 }] }],
  questions: [
    { kind: 'ux', question: 'What does the empty list say?', recommended: 'No todos yet.' },
    { kind: 'product', question: 'Is the list shared?', recommended: 'No, it stays local.' },
  ],
  criteria: [
    { text: 'An empty list shows a text.', check: 'test', how: 'Render no todos and read the text.' },
    { text: 'The text is easy to read.', check: 'manual', how: STATES },
  ],
  risks: [],
  out_of_scope: [],
  ui: true,
});
const text = (name: string, y: number) => ({ type: 'text', name, x: 10, y, width: 100, height: 20, text: name });
const frames = (names: readonly string[], ...children: unknown[]) => ({
  frames: names.map((name) => ({ name, width: 300, height: 200, fill: '#FFFFFF', children })),
});
const OVERLAPPING = frames(['Empty list'], text('Title', 10), text('Hint', 20));
const V1 = frames(['Empty list'], text('Title', 10));
const V2 = frames(['Empty', 'List', 'Error', 'Loading', 'Filter empty'], text('Title', 10));

const previousHome = process.env.FACTORY_HOME;
const homes: string[] = [];

afterEach(async () => {
  for (const server of openInspectServers.splice(0)) {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  }
  if (previousHome === undefined) delete process.env.FACTORY_HOME;
  else process.env.FACTORY_HOME = previousHome;
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});

/** The real `refine` and `resume` commands in a throwaway home, each step answered by the next reply. `costly` spends the whole cap. */
async function arrange(replies: readonly unknown[], costly?: string) {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'factory-inspect-refine-l3-')));
  homes.push(home);
  writeFileSync(join(home, '.factory-dev-home'), 'factory dev home marker\n');
  writeFileSync(join(home, 'config.yaml'), `version: 1\n\nfigcraft:\n  command: ${JSON.stringify(FAKE_FIGCRAFT)}\n\n${renderModelsSectionYaml()}\n`);
  process.env.FACTORY_HOME = home;
  const deps = createFakeDeps();
  const queue = [...replies];
  const runtime = (): WorkerRuntime => {
    const processTable = createPosixProcessTable();
    const spawner = createPosixSpawner({ processTable, deps });
    const play = (json: unknown, costUsd = 0) =>
      createFakeWorkerRuntime({ scenario: { final: { json }, usage: { inputTokens: 90, outputTokens: 10 }, costUsd }, spawner, processTable, deps });
    return {
      ...play({}),
      start: (request) => {
        // Every step starts at a later time than the one before it.
        deps.advance(1000);
        return play(queue.shift(), request.stepId === costly ? 1000 : 0).start(request);
      },
    };
  };
  const cost = { rateTable: {}, minutes: 30, expectedUsage: [] };
  const source = createRecordingTicketSource({
    tickets: { 'FE-123': { key: 'FE-123', summary: 'Empty list', description: 'Example `src/todos.ts`.', acceptanceCriteria: 'It works well.', status: 'To Do' } },
  });
  const commands = {
    refine: createRefineCommand({ deps, source, runtime, model: 'test-model', probe: probe(), loadCatalog: catalogSpy().loadCatalog, cost }),
    resume: createResumeCommand({ deps, cost, runtime: runtime() }),
    inspect: createInspectCommand({ deps, factoryVersion: '0.0.0-test' }),
  };
  const checkout = join(home, 'cache', 'sandbox', 'todo-app');
  const factory = async (...argv: string[]) => {
    const ran = await runCapture([...argv, '--json'], { cwd: checkout, commands });
    return { exitCode: ran.exitCode, printed: ran.stdout + ran.stderr };
  };
  const unpacked = await runCapture(['dev-init', '--sample', 'todo-v0', '--json'], { cwd: home });
  expect(unpacked.exitCode, unpacked.stderr).toBe(0);
  const sql = (statement: string) => {
    const db = openRaw(join(home, 'factory.db'));
    try {
      return db.prepare(statement).all();
    } finally {
      db.close();
    }
  };
  /** The event log is append-only, so a damaged payload needs its guard off. */
  const damageExport = (payload: string) => {
    sql('DROP TRIGGER events_no_update');
    sql(`UPDATE events SET payload_json = ${payload} WHERE type = 'mockup_exported'`);
  };
  const runId = () => String(sql('SELECT run_id FROM runs')[0]?.run_id);
  return { factory, source, sql, damageExport, runId, folder: () => join(runFolderPath(process.env, 'todo-app', 'FE-123'), 'runs', runId()) };
}

type Factory = Awaited<ReturnType<typeof arrange>>;

/** Serves the run and reads it over HTTP, as the page does. */
async function inspect({ factory, runId }: Factory) {
  expect((await factory('inspect')).exitCode).toBe(0);
  const address = openInspectServers.at(-1)?.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;
  const at = (path: string) => fetch(`http://127.0.0.1:${port}${path}`, { headers: { connection: 'close' } });
  const step = async (name: string, attempt = 1) => {
    const body = await (await at(`/api/runs/${runId()}/steps/${name}/${attempt}`)).json() as { step: { grill_outputs: unknown; mockup_outputs: unknown } };
    return body.step;
  };
  return { at, step };
}

const NOTE = 'Two lines:\n- bigger title';
let revisedRun: { box: Factory; home: string; copy: string } | undefined;

afterAll(() => {
  if (revisedRun !== undefined) rmSync(revisedRun.copy, { recursive: true, force: true });
});

/** A v1 that is changed to v2, whose first drawing overlaps. Run once: later tests get its home back at the same path, because the events hold absolute paths. */
async function revised() {
  if (revisedRun !== undefined) {
    const { box, home, copy } = revisedRun;
    cpSync(copy, home, { recursive: true, verbatimSymlinks: true });
    homes.push(home);
    process.env.FACTORY_HOME = home;
    return box;
  }
  const box = await arrange([grill(999), grill(1), V1, grill(1, 'In a map.'), OVERLAPPING, V2]);
  const first = await box.factory('refine', 'FE-123');
  expect(first.exitCode, first.printed).toBe(0);
  const second = await box.factory('resume', 'FE-123', '--changes', '--note', NOTE);
  expect(second.exitCode, second.printed).toBe(0);
  const home = process.env.FACTORY_HOME ?? '';
  const copy = realpathSync.native(mkdtempSync(join(tmpdir(), 'factory-inspect-refine-l3-copy-')));
  cpSync(home, copy, { recursive: true, verbatimSymlinks: true });
  revisedRun = { box, home, copy };
  return box;
}

test('a grill sent back for a bad citation shows why, and the reply that passed', async () => {
  const box = await arrange([grill(999), grill(1), V1]);
  expect((await box.factory('refine', 'FE-123')).exitCode).toBe(0);
  const { step } = await inspect(box);

  expect((await step('grill', 2)).grill_outputs).toEqual({
    gap: null,
    replaced_by: null,
    sent_back: true,
    attempts: [
      { attempt: 1, status: 'failed', exit_reason: 'malformed', problems: expect.stringMatching(/^bad citations in decisions\.md: src\/todos\.ts:999 \(the file has \d+ lines\)$/) },
      { attempt: 2, status: 'done', exit_reason: 'ok', problems: null },
    ],
    answers: [{ question: 'Where are todos kept?', answer: 'In one array in memory.', citations: ['src/todos.ts:1'] }],
    defaults: [{ question: 'How is the empty text styled?', choice: 'Like the other plain text.', undo: 'Change one class.', citations: ['src/todos.ts:2'] }],
    questions: [
      { number: 1, kind: 'product', question: 'Is the list shared?', recommended: 'No, it stays local.' },
      { number: 2, kind: 'ux', question: 'What does the empty list say?', recommended: 'No todos yet.' },
    ],
    criteria: [
      { number: 1, check: 'test', text: 'An empty list shows a text.', how: 'Render no todos and read the text.' },
      { number: 2, check: 'manual', text: 'The text is easy to read.', how: STATES },
    ],
  });
  expect((await step('mockup-v1')).grill_outputs).toBeNull();
  expect(box.source.calls).toEqual([{ method: 'fetchTicket', key: 'FE-123' }]);
});

test('a grill whose first attempt passed was not sent back, and a missing or damaged grill.json is a gap', async () => {
  const box = await arrange([grill(1), V1]);
  expect((await box.factory('refine', 'FE-123')).exitCode).toBe(0);
  const { step } = await inspect(box);
  expect((await step('grill')).grill_outputs).toMatchObject({ gap: null, sent_back: false, attempts: [{ attempt: 1, status: 'done' }] });

  writeFileSync(join(box.folder(), 'grill.json'), '{"criteria":[]}');
  expect((await step('grill')).grill_outputs).toMatchObject({ gap: 'missing', answers: [], criteria: [] });
  rmSync(join(box.folder(), 'grill.json'));
  expect((await step('grill')).grill_outputs).toMatchObject({ gap: 'missing', answers: [], criteria: [] });
});

test('a revision owns grill.json, so the first grill shows a gap instead of the later reply', async () => {
  const { step } = await inspect(await revised());

  expect((await step('grill', 2)).grill_outputs).toMatchObject({ gap: 'replaced', replaced_by: { step: 'grill-v2', attempt: 1 }, answers: [] });
  expect((await step('grill-v2')).grill_outputs).toMatchObject({ gap: null, sent_back: false, answers: [{ answer: 'In a map.' }] });
});

test('a revision that a cap stopped after its grill wrote no grill.json, so the first grill keeps its reply', async () => {
  const box = await arrange([grill(1), V1, grill(1, 'In a map.')], 'grill-v2');
  expect((await box.factory('refine', 'FE-123')).exitCode).toBe(0);
  await box.factory('resume', 'FE-123', '--changes', '--note', 'Use a map');
  expect(box.sql('SELECT status FROM runs')).toEqual([{ status: 'budget' }]);
  expect(box.sql("SELECT status FROM steps WHERE step = 'grill-v2'")).toEqual([{ status: 'done' }]);
  const { step } = await inspect(box);

  expect((await step('grill')).grill_outputs).toMatchObject({ gap: null, answers: [{ answer: 'In one array in memory.' }] });
  expect((await step('grill-v2')).grill_outputs).toMatchObject({ gap: 'missing', answers: [] });
});

test('the fix drawing that exported v2 has its PNGs, note, overlap and both drawings', async () => {
  const box = await revised();
  writeFileSync(join(box.folder(), 'mockup', 'v2-1-empty.png'), pngOf(4, 3, () => [0, 0, 0, 255]));
  rmSync(join(box.folder(), 'mockup', 'v2-5-filter-empty.png'));
  const { at, step } = await inspect(box);
  const url = (file: string) => `/api/runs/${box.runId()}/steps/mockup-v2-fix1/1/mockups/${file}`;

  expect((await step('mockup-v2-fix1')).mockup_outputs).toEqual({
    gap: null,
    sent_back_to: null,
    version_name: 'FE-123 v2',
    pngs: [
      { file: 'v2-1-empty.png', url: url('v2-1-empty.png'), bytes: expect.any(Number), width: 4, height: 3 },
      { file: 'v2-2-list.png', url: url('v2-2-list.png'), bytes: 8, width: null, height: null },
      { file: 'v2-3-error.png', url: url('v2-3-error.png'), bytes: 8, width: null, height: null },
      { file: 'v2-4-loading.png', url: url('v2-4-loading.png'), bytes: 8, width: null, height: null },
      { file: 'v2-5-filter-empty.png', url: null, bytes: null, width: null, height: null },
    ],
    answering: { note: NOTE, comments: 0, overlaps: ['Empty list: "Title" overlaps "Hint"'] },
    drawings: [
      { step: 'mockup-v2', overlaps: 1, sent_back_to: 'mockup-v2-fix1' },
      { step: 'mockup-v2-fix1', overlaps: 0, sent_back_to: null },
    ],
  });
  const served = await at(url('v2-2-list.png'));
  expect([served.status, served.headers.get('content-type'), await served.text()]).toEqual([200, 'image/png', 'fake png']);
});

test('each version keeps its own PNGs, and a drawing that was sent back has none', async () => {
  const box = await revised();
  const { at, step } = await inspect(box);

  expect((await step('mockup-v1')).mockup_outputs).toMatchObject({
    version_name: 'FE-123 v1',
    pngs: [{ file: 'v1-1-empty-list.png' }],
    answering: { note: null, comments: 0, overlaps: null },
    drawings: [{ step: 'mockup-v1', overlaps: 0 }],
  });
  expect((await step('mockup-v2')).mockup_outputs).toMatchObject({ gap: 'sent_back', sent_back_to: 'mockup-v2-fix1', version_name: null, pngs: [] });
  const status = async (path: string) => (await at(`/api/runs/${box.runId()}/steps/${path}`)).status;
  expect(await status('mockup-v1/1/mockups/v1-1-empty-list.png')).toBe(200);
  expect(await status('mockup-v1/1/mockups/v2-1-empty.png')).toBe(404);
  expect(await status('mockup-v2/1/mockups/v2-1-empty.png')).toBe(404);
});

test('a PNG no event names, or one outside the run folder, is not found', async () => {
  const box = await revised();
  const exports = join(box.folder(), 'mockup');
  const outside = join(process.env.FACTORY_HOME ?? '', 'secret.png');
  writeFileSync(outside, 'secret');
  writeFileSync(join(exports, 'v2-9-extra.png'), 'fake png');
  rmSync(join(exports, 'v2-1-empty.png'));
  symlinkSync(outside, join(exports, 'v2-1-empty.png'));
  const { at, step } = await inspect(box);
  const status = async (file: string) => (await at(`/api/runs/${box.runId()}/steps/mockup-v2-fix1/1/mockups/${file}`)).status;

  expect(await status('v2-9-extra.png')).toBe(404);
  expect(await status('v2-1-empty.png')).toBe(404);
  expect(await status('..%2F..%2Fgrill.json')).toBe(404);
  expect((await step('mockup-v2-fix1')).mockup_outputs).toMatchObject({ gap: null, pngs: [{ file: 'v2-1-empty.png', url: null }, {}, {}, {}, {}] });
  expect(await (await at(`/api/runs/${box.runId()}/refinement`)).json()).toMatchObject({ refinement: { mockup: { pngs: [{ file: 'v2-1-empty.png', url: null }, {}, {}, {}, {}] } } });
});

test('an event that names a PNG outside the run folder serves nothing', async () => {
  const box = await revised();
  const outside = join(process.env.FACTORY_HOME ?? '', 'secret.png');
  writeFileSync(outside, 'secret');
  box.damageExport(`json_set(payload_json, '$.pngs', json_array('${outside}'))`);
  const { at, step } = await inspect(box);

  expect((await step('mockup-v2-fix1')).mockup_outputs).toMatchObject({ pngs: [{ file: 'secret.png', url: null }] });
  expect((await at(`/api/runs/${box.runId()}/steps/mockup-v2-fix1/1/mockups/secret.png`)).status).toBe(404);
});

test('a malformed export and an unreadable prompt are gaps', async () => {
  const box = await revised();
  const { step } = await inspect(box);
  const outputs = async () => (await step('mockup-v2-fix1')).mockup_outputs;

  writeFileSync(join(box.folder(), 'prompts', 'mockup-v2-fix1.md'), 'cut off');
  expect(await outputs()).toMatchObject({ gap: null, answering: null, drawings: [{ step: 'mockup-v2', overlaps: null }, { step: 'mockup-v2-fix1' }] });
  box.damageExport("'{}'");
  expect(await outputs()).toMatchObject({ gap: 'malformed', version_name: null, pngs: [] });
});

test('three overlapping drawings export nothing, so the last one is a gap and not sent back', async () => {
  const box = await arrange([grill(1), OVERLAPPING, OVERLAPPING, OVERLAPPING]);
  expect((await box.factory('refine', 'FE-123')).exitCode).toBe(1);
  const { step } = await inspect(box);

  expect((await step('mockup-v1-fix1')).mockup_outputs).toMatchObject({ gap: 'sent_back', sent_back_to: 'mockup-v1-fix2' });
  expect((await step('mockup-v1-fix2')).mockup_outputs).toMatchObject({ gap: 'not_exported', sent_back_to: null, pngs: [] });
});

test('the open comments of a revision are counted, and comments that cannot be read are not', async () => {
  const box = await revised();
  const { step } = await inspect(box);
  const path = join(box.folder(), 'prompts', 'mockup-v2-fix1.md');
  const saved = readFileSync(path, 'utf8');
  const withComments = (json: string) => writeFileSync(path, saved.replace('- bigger title\n', `- bigger title\nComments on the mockup, as JSON: ${json}\n`));

  withComments('[{"id":7,"text":"Larger"},{"id":8,"text":"Darker"}]');
  expect((await step('mockup-v2-fix1')).mockup_outputs).toMatchObject({ answering: { note: NOTE, comments: 2 } });
  withComments('[{"id":7');
  expect((await step('mockup-v2-fix1')).mockup_outputs).toMatchObject({ answering: { note: NOTE, comments: null } });
});
