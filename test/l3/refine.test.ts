import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { parse, stringify } from 'yaml';

import { createInspectCommand, openInspectServers } from '../../src/cli/inspect.js';
import { runCli } from '../../src/cli/main.js';
import { createPlanCommand } from '../../src/cli/plan.js';
import { createRefineCommand } from '../../src/cli/refine.js';
import { createResumeCommand } from '../../src/cli/resume.js';
import { renderModelsSectionYaml } from '../../src/config/models.js';
import { openEventLog, openEventLogReadOnly } from '../../src/event-log/open.js';
import { createPosixProcessTable } from '../../src/ports/process-table.js';
import { createPosixSpawner } from '../../src/ports/spawner.js';
import { createRecordingTicketSource } from '../../src/ports/ticket-source.js';
import { runFolderPath } from '../../src/run-folder/path.js';
import { readRefinement } from '../../src/inspect/refinement.js';
import { openSession } from '../../src/session/session.js';
import type { StepRequest } from '../../src/worker-runtime/types.js';
import { parseEnvelope, type CliRun } from '../support/cli-harness.js';
import { createFakeDeps, type FakeDeps } from '../support/fake-deps.js';
import { createFakeWorkerRuntime, loadScenario, type WorkerScenario } from '../support/fake-worker.js';
import { catalogSpy, probe } from '../support/preflight.js';
import { scopeConfig } from '../support/write-scope.js';

const GRILL = {
  answers: [
    {
      question: 'Where are todos kept?',
      answer: 'In one array in memory.',
      citations: [
        { file: 'src/todos.ts', line: 1 },
        { file: 'src/todos.ts', line: 4 },
      ],
    },
  ],
  defaults: [
    {
      question: 'How is the empty text styled?',
      choice: 'Like the other plain text.',
      undo: 'Change one class.',
      citations: [{ file: 'src/todos.ts', line: 2 }],
    },
  ],
  questions: [
    { kind: 'ux', question: 'What does the empty list say?', recommended: 'No todos yet.' },
    { kind: 'product', question: 'Is the list shared?', recommended: 'No, it stays local.' },
  ],
  criteria: [
    { text: 'An empty list shows a text.', check: 'test', how: 'Render no todos and read the text.' },
    { text: 'The text is easy to read.', check: 'manual', how: 'Open the page.' },
  ],
  risks: ['The text may be cut on a small screen.'],
  out_of_scope: ['Sorting.'],
  ui: false,
};

const DECISIONS = `# Decisions: FE-123

## Answered from the repo

1. Where are todos kept? Answer: In one array in memory. Evidence: \`src/todos.ts:1\`, \`src/todos.ts:4\`

## You Decide

1. How is the empty text styled? Default: Like the other plain text. Precedent: \`src/todos.ts:2\` Undo: Change one class.
`;
const REFINED_ACS = `# Refined acceptance criteria: FE-123

## Acceptance criteria

1. [test] An empty list shows a text. Check: Render no todos and read the text.
2. [manual] The text is easy to read. Check: Open the page.

## Open risks

- The text may be cut on a small screen.

## Out of scope

- Sorting.
`;
const QUESTIONS = `# Open questions: FE-123

## Product

1. Is the list shared? Recommended: No, it stays local.

## UX

2. What does the empty list say? Recommended: No todos yet.
`;

const createdHomes: string[] = [];
const previousFactoryHome = process.env.FACTORY_HOME;

afterEach(() => {
  if (previousFactoryHome === undefined) delete process.env.FACTORY_HOME;
  else process.env.FACTORY_HOME = previousFactoryHome;
  for (const home of createdHomes.splice(0)) rmSync(home, { recursive: true, force: true });
});

async function capture(argv: string[], cwd: string, commands?: Parameters<typeof runCli>[0]['commands']): Promise<CliRun> {
  let stdout = '';
  let stderr = '';
  const options: Parameters<typeof runCli>[0] = {
    processVersion: 'v22.13.0',
    runGitVersion: async () => 'git version 2.40.0',
    packageVersion: '0.0.0-test',
    cwd,
    argv,
    stdout: (text) => {
      stdout += text;
    },
    stderr: (text) => {
      stderr += text;
    },
  };
  if (commands !== undefined) options.commands = commands;
  const exitCode = await runCli(options);
  return { exitCode, stdout, stderr };
}

function query(sql: string): Array<Record<string, unknown>> {
  const reader = openEventLogReadOnly({ env: process.env });
  try {
    return reader.query(sql);
  } finally {
    reader.close();
  }
}

/** One `factory refine FE-123` in a marked throwaway home with the unpacked sample. */
interface RefineSetup {
  acceptanceCriteria?: string;
  description?: string;
  /** The key on the command line. The ticket system only has FE-123. */
  ticket?: string;
  /** Replies of the mockup steps, one per step in order. */
  drawings?: readonly unknown[];
  /** Runs after the sample is unpacked, before the command. */
  arrange?: () => void;
  argv?: readonly string[];
}

const FAKE_FIGCRAFT = join(import.meta.dirname, '..', 'support', 'fake-figcraft-mcp.mjs');

async function refine(
  scenario: WorkerScenario,
  { acceptanceCriteria = 'It works well.', description = 'Example `src/todos.ts`.', ticket = 'FE-123', drawings = [], arrange, argv = [] }: RefineSetup = {},
) {
  const factoryHome = realpathSync.native(mkdtempSync(join(tmpdir(), 'factory-refine-l3-')));
  createdHomes.push(factoryHome);
  writeFileSync(join(factoryHome, '.factory-dev-home'), 'factory dev home marker\n');
  writeFileSync(join(factoryHome, 'config.yaml'), `version: 1\n\nfigcraft:\n  command: ${JSON.stringify(FAKE_FIGCRAFT)}\n\n${renderModelsSectionYaml()}\n`);
  process.env.FACTORY_HOME = factoryHome;
  const unpacked = await capture(['dev-init', '--sample', 'todo-v0', '--json'], factoryHome);
  expect(unpacked.exitCode, unpacked.stderr).toBe(0);
  const tempDir = join(factoryHome, 'scratch');
  mkdirSync(tempDir);
  arrange?.();

  const requests: StepRequest[] = [];
  const deps: FakeDeps = createFakeDeps();
  const source = createRecordingTicketSource({
    tickets: {
      'FE-123': { key: 'FE-123', summary: 'Empty list', description, acceptanceCriteria, status: 'To Do' },
    },
  });
  const result = await capture(['refine', ticket, ...argv, '--json'], join(factoryHome, 'cache', 'sandbox', 'todo-app'), {
    refine: createRefineCommand({
      deps,
      source,
      runtime: ({ deps, log, spawner, processTable }) => {
        const worker = (played: WorkerScenario) => createFakeWorkerRuntime({ scenario: played, spawner, processTable, deps, eventLog: log });
        const fake = worker(scenario);
        let drawing = 0;
        return {
          ...fake,
          start: (request) => {
            requests.push(request);
            if (!request.stepId.startsWith('mockup')) return fake.start(request);
            return worker({ final: { json: drawings[drawing++] } }).start(request);
          },
        };
      },
      model: 'test-model',
      probe: probe(),
      loadCatalog: catalogSpy().loadCatalog,
      writeScope: { config: scopeConfig(), tempDir },
      cost: { rateTable: {}, minutes: 30, expectedUsage: [] },
    }),
  });
  return { result, requests, source, factoryHome, deps };
}

/** `factory resume FE-123 ...` on the run of `refine`, with one reply per started step. */
async function resume(refined: Awaited<ReturnType<typeof refine>>, argv: readonly string[], replies: readonly unknown[] = []) {
  const requests: StepRequest[] = [];
  const log = openEventLog({ env: process.env, deps: refined.deps });
  const processTable = createPosixProcessTable();
  const spawner = createPosixSpawner({ processTable, deps: refined.deps });
  const worker = (json: unknown) => createFakeWorkerRuntime({ scenario: { final: { json } }, spawner, processTable, deps: refined.deps, eventLog: log });
  try {
    const result = await capture(['resume', 'FE-123', ...argv, '--json'], join(refined.factoryHome, 'cache', 'sandbox', 'todo-app'), {
      resume: createResumeCommand({
        deps: refined.deps,
        runtime: {
          ...worker({}),
          start: (request) => {
            requests.push(request);
            return worker(replies[requests.length - 1]).start(request);
          },
        },
        cost: { rateTable: {}, minutes: 30, expectedUsage: [] },
      }),
    });
    return { result, requests };
  } finally {
    log.close();
  }
}

const PLAN_SCENARIO = join(import.meta.dirname, '..', 'fixtures', 'worker-scenarios', 'plan-only.json');

/** `factory plan FE-123` after `refine`, with the ticket as it is `now`. */
async function plan(
  refined: Awaited<ReturnType<typeof refine>>,
  now: { acceptanceCriteria?: string; description?: string } = {},
  scenario: WorkerScenario = loadScenario(PLAN_SCENARIO),
) {
  const requests: StepRequest[] = [];
  const source = createRecordingTicketSource({
    tickets: {
      'FE-123': { key: 'FE-123', summary: 'Empty list', description: 'Example `src/todos.ts`.', acceptanceCriteria: 'It works well.', status: 'To Do', ...now },
    },
  });
  const result = await capture(['plan', 'FE-123', '--json'], join(refined.factoryHome, 'cache', 'sandbox', 'todo-app'), {
    plan: createPlanCommand({
      deps: refined.deps,
      source,
      runtime: ({ deps, log, spawner, processTable }) => {
        const fake = createFakeWorkerRuntime({ scenario, spawner, processTable, deps, eventLog: log });
        return { ...fake, start: (request) => (requests.push(request), fake.start(request)) };
      },
      model: 'test-model',
      probe: probe(),
      loadCatalog: catalogSpy().loadCatalog,
      writeScope: { config: scopeConfig(), tempDir: join(refined.factoryHome, 'scratch') },
    }),
  });
  return { result, requests, source };
}

/** The per-run folder of the only run. */
function runFolder(): string {
  return join(runFolderPath(process.env, 'todo-app', 'FE-123'), 'runs', String(query('SELECT run_id FROM runs')[0]?.run_id));
}

const text = (name: string, y: number) => ({ type: 'text', name, x: 10, y, width: 100, height: 20, text: name });
const drawing = (...children: unknown[]) => ({ frames: [{ name: 'Empty list', width: 300, height: 200, fill: '#FFFFFF', children }] });
/** A UI ticket's criteria have to name the three states. */
const STATES = 'Open the page. Check the empty, loading and error states.';
const UI_REPLY = { ...GRILL, ui: true, criteria: [GRILL.criteria[0], { ...GRILL.criteria[1], how: STATES }] };
const UI_GRILL = { final: { json: UI_REPLY } };

const figcraftCalls = () =>
  readFileSync(join(runFolder(), 'figcraft-calls.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as { tool?: string; args?: string[]; env?: string[] });

describe('factory refine draws the mockup with FigCraft at L3 (FAC-257)', () => {
  test('a UI ticket gets a named version with a PNG per frame, from a server confined to the run folder', async () => {
    const { result, source } = await refine(UI_GRILL, { drawings: [drawing(text('Title', 10), text('Hint', 40))] });

    expect(result.exitCode, result.stderr).toBe(0);
    const folder = runFolder();
    const png = join(folder, 'mockup', 'v1-1-empty-list.png');
    expect(readFileSync(png, 'utf8')).toBe('fake png');
    expect(readdirSync(join(folder, 'mockup'))).toEqual(['v1-1-empty-list.png']);
    expect(existsSync(join(folder, 'mockup.figcraft'))).toBe(true);

    const [spawned, ...calls] = figcraftCalls();
    expect(spawned?.args).toEqual(['mcp', '--headless', '--automation-read-root', folder, '--automation-write-root', folder]);
    expect(spawned?.env?.filter((key) => key.startsWith('FIGCRAFT') || key.startsWith('FACTORY'))).toEqual([]);
    // The overlap check (get_node) comes before the version, the save and the exports.
    expect(calls.map((call) => call.tool)).toEqual(['create_node', 'get_node', 'run_command', 'save_file', 'export']);

    const [event] = query("SELECT payload_json FROM events WHERE type = 'mockup_exported'");
    expect(JSON.parse(String(event?.payload_json))).toEqual({
      version_id: 'version-1',
      version_name: 'FE-123 v1',
      file: join(folder, 'mockup.figcraft'),
      pngs: [png],
    });
    expect(source.calls).toEqual([{ method: 'fetchTicket', key: 'FE-123' }]);
  });

  test('overlapping layers are sent back to the model and nothing is exported for them', async () => {
    const { result, requests } = await refine(
      UI_GRILL,
      { drawings: [drawing(text('Title', 10), text('Hint', 20)), drawing(text('Title', 10), text('Hint', 40))] },
    );

    expect(result.exitCode, result.stderr).toBe(0);
    expect(requests.map((request) => request.stepId)).toEqual(['grill', 'mockup-v1', 'mockup-v1-fix1']);
    expect(requests[2]?.prompt).toContain('Empty list: "Title" overlaps "Hint"');
    expect(figcraftCalls().filter((call) => call.tool === 'export')).toHaveLength(1);
  });

  test('layers that still overlap after three drawings stop the run with no export', async () => {
    const overlapping = drawing(text('Title', 10), text('Hint', 20));
    const { result } = await refine(UI_GRILL, { drawings: [overlapping, overlapping, overlapping] });

    expect(result.exitCode).toBe(1);
    expect(parseEnvelope(result)).toMatchObject({ errors: [{ code: 'mockup_overlap' }] });
    expect(query('SELECT status FROM runs')).toEqual([{ status: 'needs_human' }]);
    expect(existsSync(join(runFolder(), 'mockup'))).toBe(false);
  });

  test('--ref images are copied into the run folder and named in the mockup prompt', async () => {
    const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'factory-ref-')));
    createdHomes.push(dir);
    writeFileSync(join(dir, 'shot.png'), 'reference bytes');

    const { result, requests } = await refine(
      UI_GRILL,
      { drawings: [drawing(text('Title', 10))], argv: ['--ref', join(dir, 'shot.png')] },
    );

    expect(result.exitCode, result.stderr).toBe(0);
    const copy = join(runFolder(), 'context', 'refs', '1-shot.png');
    expect(readFileSync(copy, 'utf8')).toBe('reference bytes');
    expect(requests[1]?.prompt).toContain(copy);
  });

  test('a --ref that does not exist is refused before a run starts', async () => {
    const { result, requests, source } = await refine(UI_GRILL, { argv: ['--ref', 'missing.png'] });

    expect(result.exitCode).toBe(2);
    expect(parseEnvelope(result)).toMatchObject({ errors: [{ code: 'reference_invalid' }] });
    expect(requests).toEqual([]);
    expect(source.calls).toEqual([]);
  });
});

const TITLE = drawing(text('Title', 10));
const status = () => query('SELECT status FROM runs').map((row) => row.status);
const payloads = (type: string): unknown[] =>
  query(`SELECT payload_json FROM events WHERE type = '${type}' ORDER BY id`).map((row) => JSON.parse(String(row.payload_json)));

interface FigcraftDoc {
  frames: Array<{ id: number; devStatus?: string }>;
  versions: string[];
  comments: Array<{ id: number; text: string; author: string; resolved?: boolean }>;
}
const readDoc = () => JSON.parse(readFileSync(join(runFolder(), 'mockup.figcraft'), 'utf8')) as FigcraftDoc;
/** A person's comment, left in the file with their own FigCraft. */
function comment(note: string): void {
  writeFileSync(join(runFolder(), 'mockup.figcraft'), JSON.stringify({ ...readDoc(), comments: [{ id: 7, text: note, author: 'Ada' }] }));
}

describe('the mockup pause and factory resume at L3 (FAC-258)', () => {
  test('after the export the run waits in SQLite, with no open process and no timer', async () => {
    const { result, source, deps, factoryHome } = await refine(UI_GRILL, { drawings: [TITLE] });

    expect(result.exitCode, result.stderr).toBe(0);
    const folder = runFolder();
    expect(query('SELECT status, ended_at FROM runs')).toEqual([{ status: 'awaiting_mockup_approval', ended_at: null }]);
    expect(payloads('mockup_pause')).toEqual([
      {
        approver: 'user',
        questions: [
          { kind: 'ux', question: 'What does the empty list say?', recommended: 'No todos yet.' },
          { kind: 'product', question: 'Is the list shared?', recommended: 'No, it stays local.' },
        ],
        mockup: {
          version_id: 'version-1',
          version_name: 'FE-123 v1',
          file: join(folder, 'mockup.figcraft'),
          frame_ids: [2],
          pngs: [join(folder, 'mockup', 'v1-1-empty-list.png')],
        },
      },
    ]);
    expect(query('SELECT pid FROM processes WHERE ended_at IS NULL')).toEqual([]);
    const events = query('SELECT id FROM events').length;
    deps.advance(7 * 24 * 60 * 60_000);
    expect(query('SELECT id FROM events')).toHaveLength(events);
    expect(status()).toEqual(['awaiting_mockup_approval']);
    const shown = await capture(['status', 'FE-123'], factoryHome);
    expect(shown.stdout).toContain('Next: Approve it with factory resume FE-123 --approve, or ask for changes with factory resume FE-123 --changes --note "...".');
    expect(source.calls).toEqual([{ method: 'fetchTicket', key: 'FE-123' }]);
  });

  test('--changes sends the note and the open comments to one revision, exports v2 and pauses again', async () => {
    const refined = await refine(UI_GRILL, { drawings: [TITLE] });
    comment('Make the title bigger');
    // A week of waiting does not count toward the 30 minute cap.
    refined.deps.advance(7 * 24 * 60 * 60_000);

    const { result, requests } = await resume(refined, ['--changes', '--note', 'Say "Nothing here"'], [
      { ...UI_REPLY, questions: [] },
      TITLE,
    ]);

    expect(result.exitCode, result.stderr).toBe(0);
    expect(requests.map((request) => request.stepId)).toEqual(['grill-v2', 'mockup-v2']);
    for (const request of requests) {
      expect(request.prompt).toContain('Note: Say "Nothing here"');
      expect(request.prompt).toContain('Make the title bigger');
    }
    const folder = runFolder();
    expect(readFileSync(join(folder, 'mockup', 'v2-1-empty-list.png'), 'utf8')).toBe('fake png');
    expect(readdirSync(join(folder, 'mockup'))).toEqual(['v1-1-empty-list.png', 'v2-1-empty-list.png']);
    expect(readFileSync(join(folder, 'questions.md'), 'utf8')).toBe('# Open questions: FE-123\n\nNone.\n');
    expect(readDoc()).toMatchObject({ versions: ['FE-123 v1', 'FE-123 v2'], comments: [{ id: 7, resolved: true }] });
    expect(payloads('mockup_pause')).toMatchObject([{ mockup: { version_id: 'version-1' } }, { questions: [], mockup: { version_id: 'version-2', version_name: 'FE-123 v2' } }]);
    expect(payloads('run_status').slice(-2)).toEqual([
      { from: 'awaiting_mockup_approval', to: 'changes_requested' },
      { from: 'changes_requested', to: 'awaiting_mockup_approval' },
    ]);
    expect(parseEnvelope(result)).toMatchObject({ next_command: 'factory resume FE-123 --approve', data: { status: 'awaiting_mockup_approval' } });
    expect(refined.source.calls).toEqual([{ method: 'fetchTicket', key: 'FE-123' }]);
  });

  test('--approve marks the frames ready for dev, records who and which version, and ends the run', async () => {
    const refined = await refine(UI_GRILL, { drawings: [TITLE] });
    refined.deps.advance(60_000);

    const { result, requests } = await resume(refined, ['--approve']);

    expect(result.exitCode, result.stderr).toBe(0);
    expect(requests).toEqual([]);
    expect(readDoc().frames).toMatchObject([{ id: 2, devStatus: 'readyForDev' }]);
    expect(query("SELECT started_at, payload_json FROM events WHERE type = 'mockup_approved'")).toEqual([
      { started_at: '1970-01-01T00:01:00.000Z', payload_json: '{"version_id":"version-1","approver":"user","client":"cli"}' },
    ]);
    expect(query('SELECT status, ended_at FROM runs')).toEqual([{ status: 'approved', ended_at: '1970-01-01T00:01:00.000Z' }]);
    expect(parseEnvelope(result)).toMatchObject({ next_command: 'factory plan FE-123', data: { status: 'approved', version_id: 'version-1' } });
    expect(refined.source.calls).toEqual([{ method: 'fetchTicket', key: 'FE-123' }]);

    const again = await resume(refined, ['--approve']);
    expect(again.result.exitCode).toBe(2);
    expect(parseEnvelope(again.result)).toMatchObject({ errors: [{ code: 'not_awaiting_mockup_approval' }] });
    expect(payloads('mockup_approved')).toHaveLength(1);
  });

  test('a ticket without UI waits, is revised from the note and is approved without FigCraft', async () => {
    const refined = await refine({ final: { json: GRILL } });

    const revised = await resume(refined, ['--changes', 'Keep the list sorted'], [{ ...GRILL, risks: [] }]);
    expect(revised.result.exitCode, revised.result.stderr).toBe(0);
    expect(revised.requests.map((request) => request.stepId)).toEqual(['grill-v2']);
    expect(revised.requests[0]?.prompt).toContain('Note: Keep the list sorted');
    expect(readFileSync(join(runFolder(), 'refined-acs.md'), 'utf8')).toContain('## Open risks\n\nNone.');
    expect(JSON.parse(readFileSync(join(runFolder(), 'grill.json'), 'utf8'))).toEqual({ ...GRILL, risks: [] });

    const approved = await resume(refined, ['--approve']);
    expect(approved.result.exitCode, approved.result.stderr).toBe(0);
    expect(payloads('mockup_pause')).toMatchObject([{ mockup: null }, { mockup: null }]);
    expect(payloads('mockup_approved')).toEqual([{ version_id: null, approver: 'user', client: 'cli' }]);
    expect(status()).toEqual(['approved']);
    expect(existsSync(join(runFolder(), 'figcraft-calls.jsonl'))).toBe(false);
  });

  test('a revision that stops can be repeated, and cannot be approved in between', async () => {
    const refined = await refine(UI_GRILL, { drawings: [TITLE] });
    const overlapping = drawing(text('Title', 10), text('Hint', 20));

    const failed = await resume(refined, ['--changes', '--note', 'Add a hint'], [UI_REPLY, overlapping, overlapping, overlapping]);
    expect(failed.result.exitCode).toBe(1);
    expect(parseEnvelope(failed.result)).toMatchObject({
      errors: [{ code: 'mockup_overlap', next: 'Run factory resume FE-123 --changes again with the same --note.' }],
    });
    expect(status()).toEqual(['needs_human']);
    const approve = await resume(refined, ['--approve']);
    expect(parseEnvelope(approve.result)).toMatchObject({ errors: [{ code: 'not_awaiting_mockup_approval' }] });

    const retried = await resume(refined, ['--changes', '--note', 'Add a hint', '--minutes', '+5'], [UI_REPLY, TITLE]);
    expect(retried.result.exitCode, retried.result.stderr).toBe(0);
    expect(retried.requests.map((request) => request.stepId)).toEqual(['grill-v2', 'mockup-v2']);
    expect(payloads('resumed')).toMatchObject([{ from: 'awaiting_mockup_approval' }, { from: 'needs_human', minutes_added: 5 }]);
    expect(readDoc().versions).toEqual(['FE-123 v1', 'FE-123 v2']);
    expect(status()).toEqual(['awaiting_mockup_approval']);
  });

  test('a plain resume, a change with nothing to change and a FigCraft failure leave the run waiting', async () => {
    const refined = await refine(UI_GRILL, { drawings: [TITLE] });
    const refusals: Array<[string[], string]> = [
      [[], 'refine_not_resumable'],
      [['--changes'], 'changes_missing'],
      [['--note', 'x'], 'invalid_usage'],
      [['--approve', '--cap', '+$2'], 'invalid_usage'],
    ];
    for (const [argv, code] of refusals) {
      const { result, requests } = await resume(refined, argv);
      expect(result.exitCode, argv.join(' ')).toBe(2);
      expect(parseEnvelope(result), argv.join(' ')).toMatchObject({ errors: [{ code }] });
      expect(requests).toEqual([]);
    }
    writeFileSync(join(runFolder(), 'mockup.figcraft'), 'not a document');
    const { result } = await resume(refined, ['--approve']);
    expect(result.exitCode).toBe(1);
    expect(parseEnvelope(result)).toMatchObject({ errors: [{ code: 'figcraft_failed' }] });
    expect(payloads('mockup_approved')).toEqual([]);
    expect(status()).toEqual(['awaiting_mockup_approval']);
  });
});

describe('factory refine at L3 (FAC-255)', () => {
  test('a vague ticket is questioned once and the three files are written to the run folder, with no ticket write', async () => {
    const { result, requests, source } = await refine({ final: { json: GRILL } });

    expect(result.exitCode, result.stderr).toBe(0);
    const folder = runFolder();
    expect(readFileSync(join(folder, 'decisions.md'), 'utf8')).toBe(DECISIONS);
    expect(readFileSync(join(folder, 'refined-acs.md'), 'utf8')).toBe(REFINED_ACS);
    expect(readFileSync(join(folder, 'questions.md'), 'utf8')).toBe(QUESTIONS);
    expect(JSON.parse(readFileSync(join(folder, 'grill.json'), 'utf8'))).toEqual(GRILL);
    expect(statSync(join(folder, 'grill.json')).mode & 0o777).toBe(0o600);
    expect(source.calls).toEqual([{ method: 'fetchTicket', key: 'FE-123' }]);

    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ stepId: 'grill', role: 'planner', readOnly: true });
    expect(requests[0]?.prompt).toContain(join(folder, 'context', 'pack.json'));
    expect(query("SELECT json_extract(payload_json, '$.to') AS status FROM events WHERE type = 'run_status' ORDER BY id")).toEqual([
      { status: 'routing' },
      { status: 'context' },
      { status: 'grilling' },
      { status: 'mockup' },
      { status: 'awaiting_mockup_approval' },
    ]);
    expect(query('SELECT flow, status FROM runs')).toEqual([{ flow: 'C', status: 'awaiting_mockup_approval' }]);
    expect(parseEnvelope(result)).toMatchObject({ ok: true, next_command: null, data: { status: 'awaiting_mockup_approval', open_questions: 2, questions: join(folder, 'questions.md') } });
  });

  test('a reply whose answer has no citation is sent back once, then stops the run with no file', async () => {
    const uncited = { ...GRILL, answers: [{ question: 'Where are todos kept?', answer: 'In memory.', citations: [] }] };
    const { result, requests } = await refine({ final: { json: uncited } });

    expect(result.exitCode).toBe(1);
    expect(parseEnvelope(result)).toMatchObject({ next_command: 'factory abandon FE-123', errors: [{ code: 'refine_stopped' }] });
    expect(requests).toHaveLength(2);
    expect(payloads('run_stop')).toEqual([{ next: 'Abandon it with factory abandon FE-123, then run factory refine FE-123 again.' }]);
    expect(requests[1]?.prompt).toContain('answers.0.citations');
    expect(query('SELECT status FROM runs')).toEqual([{ status: 'needs_human' }]);
    for (const file of ['grill.json', 'decisions.md', 'refined-acs.md', 'questions.md']) expect(existsSync(join(runFolder(), file)), file).toBe(false);
  });

  test('a citation the base commit does not hold is sent back once, then stops the run naming it', async () => {
    const answer = (citations: unknown) => ({ question: 'Where are todos kept?', answer: 'In memory.', citations });
    const invented = { ...GRILL, answers: [answer([{ file: 'src/gone.ts', line: 3 }, { file: 'src/todos.ts', line: 999 }])] };
    const { result, requests, source } = await refine({ final: { json: invented } });

    expect(result.exitCode).toBe(1);
    const bad = /bad citations in decisions\.md: src\/gone\.ts:3 \(no such file, or it is empty\), src\/todos\.ts:999 \(the file has \d+ lines\)/;
    expect(parseEnvelope(result)).toMatchObject({ errors: [{ code: 'refine_unverified', message: expect.stringMatching(bad) }] });
    expect(requests).toHaveLength(2);
    expect(requests[1]?.prompt).toMatch(bad);
    expect(query('SELECT status FROM runs')).toEqual([{ status: 'needs_human' }]);
    expect(existsSync(join(runFolder(), 'decisions.md'))).toBe(false);
    expect(source.calls).toEqual([{ method: 'fetchTicket', key: 'FE-123' }]);
  });

  test('a UI ticket whose criteria miss a state is flagged with that state and draws nothing', async () => {
    const criteria = [{ text: 'The empty and error states show a text.', check: 'test', how: 'Render both.' }];
    const { result, requests, source } = await refine({ final: { json: { ...GRILL, ui: true, criteria } } });

    expect(result.exitCode).toBe(1);
    expect(parseEnvelope(result)).toMatchObject({
      errors: [{ code: 'refine_unverified', message: expect.stringContaining('covers these UI states: loading.') }],
    });
    expect(requests.map((request) => request.stepId)).toEqual(['grill', 'grill']);
    expect(existsSync(join(runFolder(), 'mockup'))).toBe(false);
    expect(source.calls).toEqual([{ method: 'fetchTicket', key: 'FE-123' }]);
  });

  test('a worker that writes a file ends the run as a breach', async () => {
    const { result } = await refine({ edits: [{ path: 'plan.md', content: 'x' }], final: { json: GRILL } });

    expect(result.exitCode).toBe(3);
    expect(query('SELECT status FROM runs')).toEqual([{ status: 'breach' }]);
  });

  test('a run folder that cannot be created leaves a refused run and calls no model', async () => {
    const arrange = () => mkdirSync(join(runFolderPath(process.env, 'todo-app', 'FE-123'), '.git'), { recursive: true });
    const { result, requests } = await refine({ final: { json: GRILL } }, { arrange });

    expect(result.exitCode).toBe(2);
    expect(parseEnvelope(result)).toMatchObject({ errors: [{ code: 'run_folder_invalid' }] });
    expect(requests).toEqual([]);
    expect(query('SELECT status FROM runs')).toEqual([{ status: 'refused' }]);
    expect(payloads('run_stop')).toEqual([{ next: 'Move the checkout out of the run folder, then run the command again.' }]);
  });

  const CLEAR = { acceptanceCriteria: 'An empty list shows the text No todos yet.' };

  test('a ticket that is ready to plan is refined too, and the route names the command (FAC-327)', async () => {
    const { result } = await refine({ final: { json: GRILL } }, CLEAR);

    expect(result.exitCode, result.stderr).toBe(0);
    expect(query('SELECT flow, tier, status FROM runs')).toEqual([{ flow: 'C', tier: 'T1', status: 'awaiting_mockup_approval' }]);
    expect(payloads('route')).toMatchObject([{ flow: 'C', rule: 'command:refine+tier:T1', decision: 'accept' }]);
  });

  test('a clear ticket that names a T2 path is refined, and factory plan still refuses it after approval (FAC-327)', async () => {
    const t2 = { ...CLEAR, description: 'Example `package.json`.' };
    const refined = await refine({ final: { json: GRILL } }, t2);
    expect(refined.result.exitCode, refined.result.stderr).toBe(0);
    expect(payloads('route')).toMatchObject([{ flow: 'C', tier: 'T2', rule: 'command:refine+tier:T2' }]);
    expect((await resume(refined, ['--approve'])).result.exitCode).toBe(0);

    const { result, requests } = await plan(refined, t2);
    expect(result.exitCode).toBe(2);
    expect(parseEnvelope(result)).toMatchObject({ errors: [{ code: 'route_refused', message: 'Tier T2 is refused.' }] });
    expect(requests).toEqual([]);
  });

  test('a ticket with its own flow C signal keeps that rule (FAC-327)', async () => {
    await refine({ final: { json: GRILL } });
    expect(payloads('route')).toMatchObject([{ rule: 'flow-c:vague:works well+tier:T1', reason: 'The acceptance criteria are vague (`works well`).' }]);
  });

  test('incomplete risk_tiers and an unreadable ticket stop before a run and a model step (FAC-327)', async () => {
    const arrange = () => {
      const path = join(String(process.env.FACTORY_HOME), 'repos', 'todo-app.yaml');
      writeFileSync(path, stringify({ ...(parse(readFileSync(path, 'utf8')) as object), risk_tiers: {} }));
    };
    const untiered = await refine({ final: { json: GRILL } }, { ...CLEAR, arrange });
    expect(untiered.result.exitCode).toBe(2);
    expect(parseEnvelope(untiered.result)).toMatchObject({ next_command: 'factory init', errors: [{ code: 'route_refused' }] });
    expect(untiered.requests).toEqual([]);
    expect(query('SELECT run_id FROM runs')).toEqual([]);

    const unread = await refine({ final: { json: GRILL } }, { ticket: 'FE-999' });
    expect(unread.result.exitCode).not.toBe(0);
    expect(unread.source.calls).toEqual([{ method: 'fetchTicket', key: 'FE-999' }]);
    expect(unread.requests).toEqual([]);
    expect(query('SELECT run_id FROM runs')).toEqual([]);
  });
});

describe('grill.json is what factory reads back (FAC-272)', () => {
  const readTab = () => {
    const reader = openEventLogReadOnly({ env: process.env });
    try {
      const runId = String(reader.query("SELECT run_id FROM runs WHERE flow = 'C'")[0]?.run_id);
      return readRefinement({ reader, env: process.env, runId }).refinement;
    } finally {
      reader.close();
    }
  };

  test('text that holds the markdown separators reaches the Refinement tab whole', async () => {
    const citations = [{ file: 'src/todos.ts', line: 1 }];
    await refine({
      final: {
        json: {
          ...GRILL,
          answers: [{ question: 'Is Answer: a label?', answer: 'Yes. Evidence: none.', citations }],
          defaults: [{ question: 'Is Default: a label?', choice: 'Keep Precedent: as text.', undo: 'Undo it.', citations }],
          criteria: [{ text: 'The label Check: is shown.', check: 'manual', how: 'Read the Check: label.' }],
        },
      },
    });

    expect(readTab()).toMatchObject({
      decisions: [
        { kind: 'cited', question: 'Is Answer: a label?', outcome: 'Yes. Evidence: none.', citations: ['src/todos.ts:1'] },
        { kind: 'you_decide', question: 'Is Default: a label?', outcome: 'Keep Precedent: as text.', citations: ['src/todos.ts:1'] },
      ],
      criteria: [{ number: 1, check: 'manual', text: 'The label Check: is shown.', how: 'Read the Check: label.' }],
    });
  });

  test('an approved run without a usable grill.json is not planned from, and the tab still loads', async () => {
    const refined = await refine({ final: { json: GRILL } });
    expect((await resume(refined, ['--approve'])).result.exitCode).toBe(0);
    const path = join(runFolder(), 'grill.json');

    for (const damage of [() => writeFileSync(path, '{"criteria":[]}'), () => rmSync(path)]) {
      damage();
      const { result, requests } = await plan(refined);
      expect(result.exitCode).toBe(2);
      expect(parseEnvelope(result)).toMatchObject({ next_command: 'factory refine FE-123', errors: [{ code: 'refinement_incomplete' }] });
      expect(requests).toEqual([]);
      expect(readTab()).toMatchObject({ questions: [{ number: 1 }, { number: 2 }], decisions: null, criteria: null });
    }
  });
});

describe('factory plan takes over an approved flow C run at L3 (FAC-259)', () => {
  test('the planner gets the decisions, the refined criteria and the approved PNG, with no ticket write', async () => {
    const refined = await refine(UI_GRILL, { drawings: [TITLE] });
    const folder = runFolder();
    expect((await resume(refined, ['--approve'])).result.exitCode).toBe(0);
    writeFileSync(join(folder, 'refined-acs.md'), '## Acceptance criteria\n\n1. [test] Edited by hand.\n');

    const { result, requests, source } = await plan(refined);

    expect(result.exitCode, result.stderr).toBe(0);
    expect(requests[0]?.prompt).toContain(
      [
        'Read these files before you plan:',
        join(folder, 'decisions.md'),
        join(folder, 'refined-acs.md'),
        join(folder, 'mockup', 'v1-1-empty-list.png'),
        'Also approved, the answers to the questions that were open:',
        '- What does the empty list say? No todos yet.',
        '- Is the list shared? No, it stays local.',
      ].join('\n'),
    );
    const run = query("SELECT run_id, status FROM runs WHERE flow = 'A'")[0];
    expect(run?.status).toBe('awaiting_approval');
    const pack = JSON.parse(readFileSync(join(folder, '..', String(run?.run_id), 'context', 'pack.json'), 'utf8')) as { criteria: unknown };
    expect(pack.criteria).toEqual([
      { ac: 1, text: '[test] An empty list shows a text. Check: Render no todos and read the text.' },
      { ac: 2, text: '[manual] The text is easy to read. Check: Open the page. Check the empty, loading and error states.' },
    ]);
    expect(source.calls).toEqual([{ method: 'fetchTicket', key: 'FE-123' }]);
  });

  test('a paused run and a ticket changed after approval are refused with the reason', async () => {
    const refined = await refine({ final: { json: GRILL } });
    const refusal = async (now?: { acceptanceCriteria: string }) => {
      const { result, requests, source } = await plan(refined, now);
      expect(result.exitCode).toBe(2);
      expect(requests).toEqual([]);
      expect(source.calls).toEqual([{ method: 'fetchTicket', key: 'FE-123' }]);
      return parseEnvelope(result);
    };

    expect(await refusal()).toMatchObject({
      next_command: 'factory resume FE-123 --approve',
      errors: [{ code: 'refinement_not_approved', message: expect.stringContaining('is awaiting_mockup_approval, not approved') }],
    });
    const session = openSession({ env: process.env, deps: refined.deps, factoryVersion: '0.0.0-test', create: true });
    try {
      session.findRun({ repo: 'todo-app', ticket: 'FE-123', which: 'open' })?.transition('changes_requested');
    } finally {
      session.close();
    }
    expect(await refusal()).toMatchObject({
      errors: [{ code: 'refinement_not_approved', message: expect.stringContaining('is changes_requested, not approved') }],
    });

    const approved = await refine({ final: { json: GRILL } });
    expect((await resume(approved, ['--approve'])).result.exitCode).toBe(0);
    const changed = await plan(approved, { acceptanceCriteria: 'It works well and sorts.' });
    expect(changed.result.exitCode).toBe(2);
    expect(parseEnvelope(changed.result)).toMatchObject({
      next_command: 'factory refine FE-123',
      errors: [{ code: 'ticket_changed', message: expect.stringContaining('(acceptanceCriteria)') }],
    });
    expect(query('SELECT flow, status FROM runs')).toEqual([{ flow: 'C', status: 'approved' }]);
  });
});

describe('the paused run in factory inspect at L3 (FAC-260)', () => {
  test('list, detail and PNG are served for a paused run, every write is refused and no ticket is written', async () => {
    const refined = await refine(UI_GRILL, { drawings: [TITLE] });
    expect(refined.result.exitCode, refined.result.stderr).toBe(0);
    const runId = String(query('SELECT run_id FROM runs')[0]?.run_id);
    const inspect = await capture(['inspect', '--json'], refined.factoryHome, {
      inspect: createInspectCommand({ deps: refined.deps, factoryVersion: '0.0.0-test' }),
    });
    expect(inspect.exitCode, inspect.stderr).toBe(0);
    const server = openInspectServers.pop();
    const address = server?.address();
    const port = typeof address === 'object' && address !== null ? address.port : 0;
    const at = (path: string, method = 'GET') => fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { connection: 'close' } });
    try {
      expect(await (await at('/api/list')).json()).toMatchObject({
        runs: [{ status: 'awaiting_mockup_approval', refinement_line: 'paused \u00b7 0 tokens \u00b7 FE-123 v1' }],
      });
      const png = `/api/runs/${runId}/refinement/png/v1-1-empty-list.png`;
      expect(await (await at(`/api/runs/${runId}/refinement`)).json()).toMatchObject({
        refinement: {
          questions: [{ number: 1, question: 'Is the list shared?' }, { number: 2, question: 'What does the empty list say?' }],
          decisions: [
            { kind: 'cited', question: 'Where are todos kept?', citations: ['src/todos.ts:1', 'src/todos.ts:4'] },
            { kind: 'you_decide', outcome: 'Like the other plain text.', citations: ['src/todos.ts:2'] },
          ],
          criteria: [{ number: 1, check: 'test', text: 'An empty list shows a text.' }, { number: 2, check: 'manual' }],
          mockup: { version_name: 'FE-123 v1', version_id: 'version-1', pngs: [{ file: 'v1-1-empty-list.png', url: png }] },
          approval: null,
        },
      });
      expect(await (await at(png)).text()).toBe('fake png');
      expect((await at(`/api/runs/${runId}/refinement/png/mockup.figcraft`)).status).toBe(404);
      for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
        expect((await at(`/api/runs/${runId}/refinement`, method)).status).toBe(405);
      }
    } finally {
      server?.closeAllConnections();
      await new Promise((done) => server?.close(done));
    }
    expect(status()).toEqual(['awaiting_mockup_approval']);
    expect(refined.source.calls).toEqual([{ method: 'fetchTicket', key: 'FE-123' }]);
  });
});

describe('factory plan takes an approved flow C run of a ticket that names no file at L3 (FAC-268)', () => {
  const NO_PATH = { description: 'The list is blank when there are no todos.' };
  const REACHES_T2 = 'plan.md allowed_paths includes package.json, which is tier T2. The ticket does not name every file, so the plan must stay in T0 and T1.';
  const planOf = (...allowed: string[]) =>
    `---\nallowed_paths:\n${allowed.map((path) => `  - ${path}\n`).join('')}deny_paths: []\nac_checks:\n  - ac: 1\n    manual: "Look."\n  - ac: 2\n    manual: "Look."\n---\n\n# Plan\n`;
  const approvedRun = async (setup: RefineSetup) => {
    const refined = await refine(UI_GRILL, { drawings: [TITLE], ...setup });
    expect((await resume(refined, ['--approve'])).result.exitCode).toBe(0);
    return refined;
  };

  test('the planner starts with the refined criteria and the run waits for approval, with no ticket write', async () => {
    const refined = await approvedRun(NO_PATH);

    const { result, requests, source } = await plan(refined, NO_PATH);

    expect(result.exitCode, result.stderr).toBe(0);
    expect(requests.map(({ stepId }) => stepId)).toEqual(['plan']);
    expect(requests[0]?.prompt).toContain('Every allowed_paths entry must match a T0 or T1 glob and no T2 glob.');
    const run = query("SELECT run_id, status, tier FROM runs WHERE flow = 'A'")[0];
    expect(run).toMatchObject({ status: 'awaiting_approval', tier: 'T1' });
    const folder = join(runFolderPath(process.env, 'todo-app', 'FE-123'), 'runs', String(run?.run_id));
    const pack = JSON.parse(readFileSync(join(folder, 'context', 'pack.json'), 'utf8')) as { criteria: unknown };
    expect(pack.criteria).toEqual([
      { ac: 1, text: '[test] An empty list shows a text. Check: Render no todos and read the text.' },
      { ac: 2, text: '[manual] The text is easy to read. Check: Open the page. Check the empty, loading and error states.' },
    ]);
    expect(source.calls).toEqual([{ method: 'fetchTicket', key: 'FE-123' }]);

    // The same check guards a plan.md that was edited after the planner wrote it.
    writeFileSync(join(folder, 'plan.md'), planOf('src/todos.ts', 'package.json'));
    const approved = await capture(['approve', 'FE-123', '--json'], join(refined.factoryHome, 'cache', 'sandbox', 'todo-app'));
    expect(approved.exitCode).toBe(2);
    expect(parseEnvelope(approved)).toMatchObject({ errors: [{ code: 'plan_invalid', message: REACHES_T2 }] });
    expect(query('SELECT id FROM approvals')).toEqual([]);
  });

  test('refined criteria that say loading/empty/error still reach a plan (FAC-268)', async () => {
    const how = 'Check the loading/empty/error states.';
    const slashed = { ...UI_REPLY, criteria: [GRILL.criteria[0], { ...GRILL.criteria[1], how }] };
    const refined = await refine({ final: { json: slashed } }, { drawings: [TITLE], ...NO_PATH });
    expect((await resume(refined, ['--approve'])).result.exitCode).toBe(0);

    const { result, requests, source } = await plan(refined, NO_PATH);

    expect(result.exitCode, result.stderr).toBe(0);
    expect(requests[0]?.prompt).toContain('Every allowed_paths entry must match a T0 or T1 glob and no T2 glob.');
    expect(query("SELECT status, tier FROM runs WHERE flow = 'A'")).toEqual([{ status: 'awaiting_approval', tier: 'T1' }]);
    expect(source.calls).toEqual([{ method: 'fetchTicket', key: 'FE-123' }]);
  });

  test('a plan that reaches a T2 path is sent back once, then stops with the path in the message', async () => {
    const refined = await approvedRun(NO_PATH);

    const { result, requests, source } = await plan(refined, NO_PATH, { edits: [{ path: 'plan.md', content: planOf('src/todos.ts', 'package.json') }] });

    expect(result.exitCode).toBe(1);
    expect(parseEnvelope(result)).toMatchObject({ errors: [{ code: 'plan_invalid', message: REACHES_T2 }] });
    expect(requests).toHaveLength(2);
    expect(requests[1]?.prompt).toContain(`The previous plan.md was rejected: ${REACHES_T2}`);
    expect(query("SELECT status FROM runs WHERE flow = 'A'")).toEqual([{ status: 'needs_human' }]);
    expect(source.calls).toEqual([{ method: 'fetchTicket', key: 'FE-123' }]);
  });

  test('an approved ticket that names a T2 path is still refused, before any worker', async () => {
    const t2 = { description: 'Example `package.json`.' };
    const { result, requests, source } = await plan(await approvedRun(t2), t2);

    expect(result.exitCode).toBe(2);
    expect(parseEnvelope(result)).toMatchObject({ errors: [{ code: 'route_refused', message: 'Tier T2 is refused.' }] });
    expect(requests).toEqual([]);
    expect(source.calls).toEqual([{ method: 'fetchTicket', key: 'FE-123' }]);
  });
});
