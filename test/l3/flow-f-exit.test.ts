import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { runM3Pass } from '../../scripts/live-m3-exit.js';
import { createReviewCommand } from '../../src/cli/review.js';
import type { M3Pass } from '../../src/cost/m3-exit-report.js';
import { createRecordingCodeHost } from '../../src/ports/code-host.js';
import { createFakePlatform } from '../../src/ports/platform.js';
import { createRecordingTicketSource } from '../../src/ports/ticket-source.js';
import { openRunFolder } from '../../src/run-folder/folder.js';
import type { StepRequest, WorkerRuntime } from '../../src/worker-runtime/types.js';
import { createFakeDeps } from '../support/fake-deps.js';
import { m3Box } from '../support/m3-exit.js';
import { catalogSpy, probe } from '../support/preflight.js';

const PULL_URL = 'https://github.com/factory-sandbox/todo-app/pull/1';
const REVIEW = {
  verdict: 'changes_requested',
  criteria: [
    { ac: 1, status: 'met', file: 'src/App.tsx', line: 49 },
    { ac: 2, status: 'unmet', file: 'src/todos.ts', line: 39 },
    { ac: 3, status: 'unmet' },
    { ac: 4, status: 'unmet', file: 'src/App.test.tsx', line: 50 },
  ],
  findings: [
    { severity: 'blocking', file: 'src/todos.ts', line: 39, text: 'Finding A.' },
    { severity: 'blocking', file: 'src/App.tsx', line: 47, text: 'Finding B.' },
    { severity: 'blocking', file: 'src/App.test.tsx', line: 50, text: 'Finding C.' },
    { severity: 'minor', file: 'src/App.tsx', line: 21, text: 'Finding D.' },
    { severity: 'minor', file: 'src/App.tsx', line: 8, text: 'Finding E.' },
  ],
};
const FILTER = {
  findings: ['keep', 'keep', 'keep', 'low_confidence', 'drop'].map((decision, index) => ({ finding: index + 1, decision, reason: `Reason ${index + 1}.` })),
};

describe('flow F on the todo-v1 review task', () => {
  const requests: StepRequest[] = [];
  const platform = createFakePlatform();
  const tickets = createRecordingTicketSource({
    tickets: {
      'TODO-2': {
        key: 'TODO-2',
        summary: 'Clear completed todos',
        description: 'The list is in `src/App.tsx`.',
        acceptanceCriteria: '- A button clears\n- A status line counts\n- An empty text shows\n- A test checks it',
        status: 'In Review',
      },
    },
  });
  const host = createRecordingCodeHost({
    pullRequests: {
      'factory-sandbox/todo-app#1': {
        number: 1,
        title: 'TODO-2 Clear completed todos',
        url: PULL_URL,
        headBranch: 'review/todo-v1',
        headSha: '646b513f3fbb2eb93f31f8a28f4b8cc818d55a54',
        baseRef: 'main',
        body: '',
      },
    },
  });
  const runtime: WorkerRuntime = {
    id: 'fake-worker',
    capabilities: () => ({ resume: false, readOnly: true, structuredOutput: true }),
    detectVersion: async () => '0',
    start: (request) => {
      requests.push(request);
      const rawText = JSON.stringify(request.stepId === 'review-1' ? REVIEW : FILTER);
      return {
        events: (async function* () {})(),
        result: Promise.resolve({ exitReason: 'ok', rawText, durationMs: 1, processes: [], costUsd: 0.5 }),
        kill: async () => {},
      };
    },
  };
  const review = createReviewCommand({
    deps: createFakeDeps(),
    codeHost: host,
    source: tickets,
    platform: () => platform,
    probe: probe(),
    loadCatalog: catalogSpy().loadCatalog,
    installRun: () => Promise.resolve({ exitCode: 0 }),
    gateRun: (command) => Promise.resolve({ exitCode: command.startsWith('npm test') ? 1 : 0, output: '', timedOut: false }),
    runtime: () => runtime,
    cost: { rateTable: {}, minutes: 15, expectedUsage: [] },
  });
  let box: ReturnType<typeof m3Box>;
  let pass: M3Pass;
  let draft = '';
  let report = '';

  beforeAll(async () => {
    box = m3Box({ review });
    try {
      pass = await runM3Pass({ env: box.env, flow: 'F', index: 0, origin: '', factory: box.factory, hiddenTest: () => false });
      const folder = openRunFolder(process.env, { repo: 'todo-app', ticket: PULL_URL }).run(String(pass.cells[0]));
      draft = readFileSync(folder.review.path, 'utf8');
      report = readFileSync(folder.report.path, 'utf8');
    } finally {
      box.restore();
    }
  });
  afterAll(() => box.remove());

  test('F-1: the pull request is read with its ticket and every gate runs on its head, red or not', () => {
    expect(tickets.calls).toEqual([{ method: 'fetchTicket', key: 'TODO-2' }]);
    expect(draft).toContain('- Head: 646b513f3fbb2eb93f31f8a28f4b8cc818d55a54\n');
    expect(draft).toContain('## Gates\n\n- lint: passed (exit 0)\n- typecheck: passed (exit 0)\n- test: failed (exit 1)\n');
  });

  test('F-2: each criterion is met or not met, with the file and line that show it', () => {
    expect(draft).toContain(
      '- ac-1: met (src/App.tsx:49) A button clears\n- ac-2: not met (src/todos.ts:39) A status line counts\n- ac-3: not met (no evidence given) An empty text shows\n- ac-4: not met (src/App.test.tsx:50) A test checks it\n',
    );
  });

  test('F-3: a second model keeps, marks and drops findings', () => {
    expect(requests.map(({ stepId, readOnly }) => [stepId, readOnly])).toEqual([
      ['review-1', true],
      ['filter-1', true],
    ]);
    expect(draft).toContain('- [minor] (low confidence) src/App.tsx:21 Finding D.\n');
    expect(draft).not.toContain('Finding E.');
    expect(report).toContain('src/App.tsx:8 Finding E. (dropped: Reason 5.)');
  });

  test('F-4: review.md is on the clipboard and no host is written to', () => {
    expect(draft).toContain('- Suggested verdict: request changes\n');
    expect(platform.clipboardWrites).toEqual([draft]);
    expect(host.calls.map((call) => call.method)).toEqual(['fetchPullRequest']);
  });

  test('the pass is graded: every planted defect caught, no false approve, no gh or acli call', () => {
    expect(pass).toMatchObject({ flow: 'F', spent: 1, failures: [] });
    expect(pass.cells.slice(3)).toEqual(['passed', '3/3', 'changes_requested', '0']);
  });
});
