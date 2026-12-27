import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import { runCli } from '../../src/cli/main.js';
import { createRefineCommand } from '../../src/cli/refine.js';
import { renderModelsSectionYaml } from '../../src/config/models.js';
import { openEventLogReadOnly } from '../../src/event-log/open.js';
import { createRecordingTicketSource } from '../../src/ports/ticket-source.js';
import { runFolderPath } from '../../src/run-folder/path.js';
import type { StepRequest } from '../../src/worker-runtime/types.js';
import { parseEnvelope, type CliRun } from '../support/cli-harness.js';
import { createFakeDeps } from '../support/fake-deps.js';
import { createFakeWorkerRuntime, type WorkerScenario } from '../support/fake-worker.js';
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
  /** Replies of the mockup steps, one per step in order. */
  drawings?: readonly unknown[];
  argv?: readonly string[];
}

const FAKE_FIGCRAFT = join(import.meta.dirname, '..', 'support', 'fake-figcraft-mcp.mjs');

async function refine(
  scenario: WorkerScenario,
  { acceptanceCriteria = 'It works well.', description = 'Example `src/todos.ts`.', drawings = [], argv = [] }: RefineSetup = {},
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

  const requests: StepRequest[] = [];
  const source = createRecordingTicketSource({
    tickets: {
      'FE-123': { key: 'FE-123', summary: 'Empty list', description, acceptanceCriteria, status: 'To Do' },
    },
  });
  const result = await capture(['refine', 'FE-123', ...argv, '--json'], join(factoryHome, 'cache', 'sandbox', 'todo-app'), {
    refine: createRefineCommand({
      deps: createFakeDeps(),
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
  return { result, requests, source };
}

/** The per-run folder of the only run. */
function runFolder(): string {
  return join(runFolderPath(process.env, 'todo-app', 'FE-123'), 'runs', String(query('SELECT run_id FROM runs')[0]?.run_id));
}

const text = (name: string, y: number) => ({ type: 'text', name, x: 10, y, width: 100, height: 20, text: name });
const drawing = (...children: unknown[]) => ({ frames: [{ name: 'Empty list', width: 300, height: 200, fill: '#FFFFFF', children }] });
const UI = { description: 'Example `src/todos.css`.' };

const figcraftCalls = () =>
  readFileSync(join(runFolder(), 'figcraft-calls.jsonl'), 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as { tool?: string; args?: string[]; env?: string[] });

describe('factory refine draws the mockup with FigCraft at L3 (FAC-257)', () => {
  test('a UI ticket gets a named version with a PNG and a PDF per frame, from a server confined to the run folder', async () => {
    const { result, source } = await refine({ final: { json: GRILL } }, { ...UI, drawings: [drawing(text('Title', 10), text('Hint', 40))] });

    expect(result.exitCode, result.stderr).toBe(0);
    const folder = runFolder();
    const png = join(folder, 'mockup', 'v1-1-empty-list.png');
    const pdf = join(folder, 'mockup', 'v1-1-empty-list.pdf');
    expect(readFileSync(png, 'utf8')).toBe('fake png');
    expect(readFileSync(pdf, 'utf8')).toBe('fake pdf');
    expect(existsSync(join(folder, 'mockup.figcraft'))).toBe(true);

    const [spawned, ...calls] = figcraftCalls();
    expect(spawned?.args).toEqual(['mcp', '--headless', '--automation-read-root', folder, '--automation-write-root', folder]);
    expect(spawned?.env?.filter((key) => key.startsWith('FIGCRAFT') || key.startsWith('FACTORY'))).toEqual([]);
    // The overlap check (get_node) comes before the version, the save and the exports.
    expect(calls.map((call) => call.tool)).toEqual(['create_node', 'get_node', 'run_command', 'save_file', 'export', 'export']);

    const [event] = query("SELECT payload_json FROM events WHERE type = 'mockup_exported'");
    expect(JSON.parse(String(event?.payload_json))).toEqual({
      version_id: 'version-1',
      version_name: 'FE-123 v1',
      file: join(folder, 'mockup.figcraft'),
      pngs: [png],
      pdfs: [pdf],
    });
    expect(source.calls).toEqual([{ method: 'fetchTicket', key: 'FE-123' }]);
  });

  test('overlapping layers are sent back to the model and nothing is exported for them', async () => {
    const { result, requests } = await refine(
      { final: { json: GRILL } },
      { ...UI, drawings: [drawing(text('Title', 10), text('Hint', 20)), drawing(text('Title', 10), text('Hint', 40))] },
    );

    expect(result.exitCode, result.stderr).toBe(0);
    expect(requests.map((request) => request.stepId)).toEqual(['grill', 'mockup-v1', 'mockup-v1-fix1']);
    expect(requests[2]?.prompt).toContain('Empty list: "Title" overlaps "Hint"');
    expect(figcraftCalls().filter((call) => call.tool === 'export')).toHaveLength(2);
  });

  test('layers that still overlap after three drawings stop the run with no export', async () => {
    const overlapping = drawing(text('Title', 10), text('Hint', 20));
    const { result } = await refine({ final: { json: GRILL } }, { ...UI, drawings: [overlapping, overlapping, overlapping] });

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
      { final: { json: GRILL } },
      { ...UI, drawings: [drawing(text('Title', 10))], argv: ['--ref', join(dir, 'shot.png')] },
    );

    expect(result.exitCode, result.stderr).toBe(0);
    const copy = join(runFolder(), 'context', 'refs', '1-shot.png');
    expect(readFileSync(copy, 'utf8')).toBe('reference bytes');
    expect(requests[1]?.prompt).toContain(copy);
  });

  test('a --ref that does not exist is refused before a run starts', async () => {
    const { result, requests, source } = await refine({ final: { json: GRILL } }, { ...UI, argv: ['--ref', 'missing.png'] });

    expect(result.exitCode).toBe(2);
    expect(parseEnvelope(result)).toMatchObject({ errors: [{ code: 'reference_invalid' }] });
    expect(requests).toEqual([]);
    expect(source.calls).toEqual([]);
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
    expect(source.calls).toEqual([{ method: 'fetchTicket', key: 'FE-123' }]);

    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ stepId: 'grill', role: 'planner', readOnly: true });
    expect(requests[0]?.prompt).toContain(join(folder, 'context', 'pack.json'));
    expect(query("SELECT json_extract(payload_json, '$.to') AS status FROM events WHERE type = 'run_status' ORDER BY id")).toEqual([
      { status: 'routing' },
      { status: 'context' },
      { status: 'grilling' },
      { status: 'needs_human' },
    ]);
    expect(query('SELECT flow, status FROM runs')).toEqual([{ flow: 'C', status: 'needs_human' }]);
    expect(parseEnvelope(result)).toMatchObject({ ok: true, data: { status: 'needs_human', open_questions: 2, questions: join(folder, 'questions.md') } });
  });

  test('a reply whose answer has no citation is sent back once, then stops the run with no file', async () => {
    const uncited = { ...GRILL, answers: [{ question: 'Where are todos kept?', answer: 'In memory.', citations: [] }] };
    const { result, requests } = await refine({ final: { json: uncited } });

    expect(result.exitCode).toBe(1);
    expect(parseEnvelope(result)).toMatchObject({ next_command: 'factory abandon FE-123', errors: [{ code: 'refine_stopped' }] });
    expect(requests).toHaveLength(2);
    expect(requests[1]?.prompt).toContain('answers.0.citations');
    expect(query('SELECT status FROM runs')).toEqual([{ status: 'needs_human' }]);
    for (const file of ['decisions.md', 'refined-acs.md', 'questions.md']) expect(existsSync(join(runFolder(), file)), file).toBe(false);
  });

  test('a worker that writes a file ends the run as a breach', async () => {
    const { result } = await refine({ edits: [{ path: 'plan.md', content: 'x' }], final: { json: GRILL } });

    expect(result.exitCode).toBe(3);
    expect(query('SELECT status FROM runs')).toEqual([{ status: 'breach' }]);
  });

  test('a ticket that is ready to plan is refused and starts no run', async () => {
    const { result, requests } = await refine({ final: { json: GRILL } }, { acceptanceCriteria: 'An empty list shows the text No todos yet.' });

    expect(result.exitCode).toBe(2);
    expect(parseEnvelope(result)).toMatchObject({ next_command: 'factory plan FE-123', errors: [{ code: 'refine_not_needed' }] });
    expect(requests).toEqual([]);
    expect(query('SELECT run_id FROM runs')).toEqual([]);
  });
});
