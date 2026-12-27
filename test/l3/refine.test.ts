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
async function refine(scenario: WorkerScenario, acceptanceCriteria = 'It works well.') {
  const factoryHome = realpathSync.native(mkdtempSync(join(tmpdir(), 'factory-refine-l3-')));
  createdHomes.push(factoryHome);
  writeFileSync(join(factoryHome, '.factory-dev-home'), 'factory dev home marker\n');
  writeFileSync(join(factoryHome, 'config.yaml'), `version: 1\n\n${renderModelsSectionYaml()}\n`);
  process.env.FACTORY_HOME = factoryHome;
  const unpacked = await capture(['dev-init', '--sample', 'todo-v0', '--json'], factoryHome);
  expect(unpacked.exitCode, unpacked.stderr).toBe(0);
  const tempDir = join(factoryHome, 'scratch');
  mkdirSync(tempDir);

  const requests: StepRequest[] = [];
  const source = createRecordingTicketSource({
    tickets: {
      'FE-123': { key: 'FE-123', summary: 'Empty list', description: 'Example `src/todos.ts`.', acceptanceCriteria, status: 'To Do' },
    },
  });
  const result = await capture(['refine', 'FE-123', '--json'], join(factoryHome, 'cache', 'sandbox', 'todo-app'), {
    refine: createRefineCommand({
      deps: createFakeDeps(),
      source,
      runtime: ({ deps, log, spawner, processTable }) => {
        const fake = createFakeWorkerRuntime({ scenario, spawner, processTable, deps, eventLog: log });
        return {
          ...fake,
          start: (request) => {
            requests.push(request);
            return fake.start(request);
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
    const { result, requests } = await refine({ final: { json: GRILL } }, 'An empty list shows the text No todos yet.');

    expect(result.exitCode).toBe(2);
    expect(parseEnvelope(result)).toMatchObject({ next_command: 'factory plan FE-123', errors: [{ code: 'refine_not_needed' }] });
    expect(requests).toEqual([]);
    expect(query('SELECT run_id FROM runs')).toEqual([]);
  });
});
