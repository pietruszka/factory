import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';

import { packTodoSandbox } from '../../scripts/pack-todo-sandbox.js';
import { defaultTicketSource } from '../../src/cli/plan.js';
import { createReviewCommand } from '../../src/cli/review.js';
import { STARTER_RISK_TIERS } from '../../src/config/starter.js';
import { runDevInit } from '../../src/dev/dev-init.js';
import { parseTicketKey } from '../../src/platform/ticket-key.js';
import { createFakePlatform } from '../../src/ports/platform.js';
import type { RunCommand } from '../../src/ports/run-command.js';
import { route } from '../../src/router/route.js';
import { readMockupInput } from '../../src/run-folder/mockup-input.js';
import { createSandboxCodeHost } from '../../src/sandbox/sandbox-ports.js';
import type { StepRequest, WorkerRuntime } from '../../src/worker-runtime/types.js';
import { parseEnvelope, runCapture } from '../support/cli-harness.js';
import { createFakeDeps } from '../support/fake-deps.js';
import { catalogSpy, probe } from '../support/preflight.js';
import { listTree, SAMPLE_MANIFEST_PATH } from '../support/todo-sandbox.js';
import { git } from '../support/work-repo.js';

const REVIEW_HEAD = '646b513f3fbb2eb93f31f8a28f4b8cc818d55a54';
const SAMPLE_FIXTURES = dirname(SAMPLE_MANIFEST_PATH);
const PULL_URL = 'https://github.com/factory-sandbox/todo-app/pull/1';

const saved = { FACTORY_HOME: process.env.FACTORY_HOME, HOME: process.env.HOME };
let root = '';
let home = '';
let checkout = '';
let devInitOutput = '';

/** Stands in for acli and gh: the sample must reach neither. */
const started: string[] = [];
const outside: RunCommand = (command) => {
  started.push(command);
  return Promise.resolve({ exitCode: 1, stdout: '', stderr: '' });
};

beforeEach(async () => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'factory-seeds-')));
  home = join(root, 'home');
  process.env.HOME = root;
  process.env.FACTORY_HOME = home;
  runDevInit(home, process.env);
  checkout = join(home, 'cache', 'sandbox', 'todo-app');
  started.length = 0;
  const run = await runCapture(['dev-init', '--sample', 'todo-v1', '--json'], { cwd: home });
  expect(run.exitCode, run.stdout).toBe(0);
  devInitOutput = run.stdout + run.stderr;
});

afterEach(() => {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  rmSync(root, { recursive: true, force: true });
});

/** Text that is only in the private files: each defect's sentence and the hidden test's title. */
function secrets(): string[] {
  const list = JSON.parse(readFileSync(join(root, 'home-private', 'todo-v1', 'planted-defects.json'), 'utf8')) as { defects: Array<{ text: string }> };
  expect(list.defects).toHaveLength(3);
  return [...list.defects.map((defect) => defect.text), 'hidden: ticking'];
}

/** Names of the places that hold a secret. Never the text, so a failure does not print the list. */
function leaks(places: Record<string, string>): string[] {
  const hidden = secrets();
  return Object.keys(places).filter((name) => hidden.some((text) => places[name]?.includes(text)));
}

/** Every file under `folder` by path. */
function filesUnder(folder: string): Record<string, string> {
  const files = listTree(folder).filter((path) => !path.endsWith('/') && statSync(join(folder, path)).isFile());
  return Object.fromEntries(files.map((path) => [path, readFileSync(join(folder, path), 'latin1')]));
}

test('dev-init --sample todo-v1 gives the review branch and the fixed tag commits', () => {
  expect(git(checkout, 'rev-parse', 'refs/heads/review/todo-v1')).toBe(REVIEW_HEAD);
  expect(JSON.parse(readFileSync(SAMPLE_MANIFEST_PATH, 'utf8'))).toMatchObject({ branches: { 'review/todo-v1': REVIEW_HEAD } });
  expect(git(checkout, 'rev-parse', 'refs/heads/review/todo-v1^')).toBe('b1fa590cc354b62a144f34100548bc875cc13325');
  expect(git(checkout, 'rev-parse', 'todo-v0^{commit}', 'todo-v1^{commit}', 'todo-v2^{commit}').split('\n')).toEqual([
    '6a4113a0c8ebf1fca6856ec25ef8114c0f9c0bd9',
    'b1fa590cc354b62a144f34100548bc875cc13325',
    'e1b96f46d6aadeb7a9150d740c565911fb5007e3',
  ]);
  expect(git(checkout, 'tag', '--list').split('\n')).toEqual(['todo-v0', 'todo-v1', 'todo-v2']);
});

test('factory review runs on the sample with no remote, and the private files reach no prompt, sandbox, worktree or output', async () => {
  const requests: StepRequest[] = [];
  const runtime: WorkerRuntime = {
    id: 'fake-worker',
    capabilities: () => ({ resume: false, readOnly: true, structuredOutput: true }),
    detectVersion: async () => '0',
    start: (request) => {
      requests.push(request);
      const criteria = [1, 2, 3, 4].map((ac) => ({ ac, status: 'met' }));
      const rawText = JSON.stringify({ verdict: 'approve', criteria, findings: [] });
      return {
        events: (async function* () {})(),
        result: Promise.resolve({ exitReason: 'ok', rawText, durationMs: 1, processes: [] }),
        kill: async () => {},
      };
    },
  };
  const review = createReviewCommand({
    deps: createFakeDeps(),
    run: outside,
    platform: () => createFakePlatform(),
    probe: probe(),
    loadCatalog: catalogSpy().loadCatalog,
    installRun: () => Promise.resolve({ exitCode: 0 }),
    gateRun: () => Promise.resolve({ exitCode: 0, output: '', timedOut: false }),
    runtime: () => runtime,
    cost: { rateTable: {}, minutes: 30, expectedUsage: [] },
  });

  const result = await runCapture(['review', PULL_URL, '--json'], { cwd: checkout, commands: { review } });

  expect(result.exitCode, result.stdout).toBe(0);
  const { data } = parseEnvelope(result) as unknown as { data: Record<string, string> };
  expect(data).toMatchObject({ ticket: 'TODO-2', head_sha: REVIEW_HEAD, status: 'passed' });
  expect(git(String(data.worktree), 'rev-parse', 'HEAD')).toBe(REVIEW_HEAD);
  expect(started).toEqual([]);
  // The diff is the review branch only: nothing of todo-v2, and no line of the todo-v1 bug.
  const patch = readFileSync(join(String(data.run_folder), 'evidence', 'diff.patch'), 'utf8');
  expect(patch.match(/^diff --git .*$/gm)).toEqual([
    'diff --git a/src/App.test.tsx b/src/App.test.tsx',
    'diff --git a/src/App.tsx b/src/App.tsx',
    'diff --git a/src/todos.ts b/src/todos.ts',
  ]);
  expect(patch).not.toContain('Planted');

  expect(readdirSync(join(root, 'home-private', 'todo-v1')).sort()).toEqual(['planted-defects.json', 'toggle.hidden.test.tsx']);
  expect(statSync(join(root, 'home-private', 'todo-v1', 'planted-defects.json')).mode & 0o777).toBe(0o600);
  // The home holds the sandbox, the worktree, the run folder and the event log. Git objects are compressed, so they are read through git.
  expect(leaks(filesUnder(home))).toEqual([]);
  expect(leaks({ objects: git(checkout, 'cat-file', '--batch-all-objects', '--batch') })).toEqual([]);
  expect(requests).toHaveLength(1);
  expect(leaks({ prompt: JSON.stringify(requests[0]?.prompt), output: devInitOutput + result.stdout + result.stderr })).toEqual([]);
  expect(devInitOutput).not.toContain('home-private');
});

test('the sandbox code host reads the review branch and refuses every write', async () => {
  const host = createSandboxCodeHost({ env: process.env, checkout });
  expect(await host.fetchPullRequest('factory-sandbox/todo-app', 1)).toMatchObject({ url: PULL_URL, headSha: REVIEW_HEAD, headBranch: 'review/todo-v1' });
  await expect(host.fetchPullRequest('factory-sandbox/todo-app', 2)).rejects.toMatchObject({ code: 'pull_request_not_found' });
  const push = { repo: 'factory-sandbox/todo-app', branch: 'factory/TODO-1', worktree: checkout, remote: '.' };
  await expect(host.push(push)).rejects.toMatchObject({ code: 'write_not_allowed', exitCode: 2 });
  await expect(host.deleteBranch(push)).rejects.toMatchObject({ code: 'write_not_allowed' });
  await expect(host.openDraftPr({ ...push, base: 'main', title: 'x', body: 'x' })).rejects.toMatchObject({ code: 'write_not_allowed' });
});

test('the sample serves its scripted tickets, and any other key or checkout goes to acli', async () => {
  const key = (value: string) => parseTicketKey(value, '');
  const source = defaultTicketSource(process.env, checkout, outside);
  const bug = await source.fetchTicket(key('TODO-1'));
  expect(bug.summary).toBe('Ticking "eggs" ticks "bread"');
  expect(route(bug, STARTER_RISK_TIERS)).toMatchObject({ flow: 'E', tier: 'T1', decision: 'accept' });
  expect((await source.fetchTicket(key('TODO-2'))).summary).toBe('Clear completed todos');
  expect(route(await source.fetchTicket(key('TODO-4')), STARTER_RISK_TIERS)).toMatchObject({ flow: 'H', tier: 'T0', decision: 'accept' });
  expect(started).toEqual([]);

  await expect(source.fetchTicket(key('FE-1'))).rejects.toThrow();
  await expect(defaultTicketSource(process.env, root, outside).fetchTicket(key('TODO-1'))).rejects.toThrow();
  expect(started).toEqual(['acli', 'acli']);
});

test('two packs give the same zip bytes', () => {
  packTodoSandbox(join(root, 'a'));
  packTodoSandbox(join(root, 'b'));
  const zip = readFileSync(join(root, 'a', 'todo-app.zip'));
  expect(readFileSync(join(root, 'b', 'todo-app.zip')).equals(zip)).toBe(true);
  expect(listTree(join(root, 'a'))).toEqual(['todo-app.manifest.json', 'todo-app.zip']);
});

test('a private folder that is a link is refused and its target stays empty', async () => {
  rmSync(join(root, 'home-private'), { recursive: true });
  mkdirSync(join(root, 'elsewhere'));
  symlinkSync(join(root, 'elsewhere'), join(root, 'home-private'));
  const run = await runCapture(['dev-init', '--sample', 'todo-v1', '--json'], { cwd: home });
  expect(run.exitCode).toBe(2);
  expect(run.stdout).toContain('sandbox_symlink');
  expect(listTree(join(root, 'elsewhere'))).toEqual([]);
});

test('dev-init --sample todo-v2 keeps the expected region in the private sibling only', async () => {
  rmSync(join(root, 'home-private'), { recursive: true });
  const run = await runCapture(['dev-init', '--sample', 'todo-v2', '--json'], { cwd: home });
  expect(run.exitCode, run.stdout).toBe(0);

  expect(listTree(join(root, 'home-private'))).toEqual(['todo-v2/', 'todo-v2/expected-region.json']);
  expect(statSync(join(root, 'home-private', 'todo-v2', 'expected-region.json')).mode & 0o777).toBe(0o600);
  expect(git(checkout, 'rev-parse', 'todo-v0^{commit}', 'todo-v1^{commit}', 'todo-v2^{commit}').split('\n')).toEqual([
    '6a4113a0c8ebf1fca6856ec25ef8114c0f9c0bd9',
    'b1fa590cc354b62a144f34100548bc875cc13325',
    'e1b96f46d6aadeb7a9150d740c565911fb5007e3',
  ]);
  expect(JSON.parse(readFileSync(SAMPLE_MANIFEST_PATH, 'utf8'))).toMatchObject({ tags: { 'todo-v2': { commit: 'e1b96f46d6aadeb7a9150d740c565911fb5007e3' } } });

  // A worktree of the sample, as a run opens one. Git objects are compressed, so they are read through git.
  const worktree = join(root, 'worktree');
  git(checkout, 'worktree', 'add', '--quiet', '--detach', worktree, 'todo-v2');
  const places = { ...filesUnder(home), ...filesUnder(worktree), objects: git(checkout, 'cat-file', '--batch-all-objects', '--batch'), output: run.stdout + run.stderr };
  // Names only, so a failure does not print the region or the sentence.
  const tells = [/expected-region/, /row-\d-col-\d/, /planted/i, /too pale|too faint/i, /row below/i];
  expect(Object.entries(places).filter(([, text]) => tells.some((tell) => tell.test(text))).map(([name]) => name)).toEqual([]);
});

test('the UI ticket names no colour, routes to an accepted UI run, and its mockup is 480x320', async () => {
  const ticket = await defaultTicketSource(process.env, checkout, outside).fetchTicket(parseTicketKey('TODO-3', ''));
  expect(route(ticket, STARTER_RISK_TIERS, { mockup: true })).toMatchObject({ flow: 'A', decision: 'accept', uiInvolvement: 'ui' });
  expect(JSON.stringify(ticket)).not.toMatch(/colou?r|heading|#[0-9a-f]{6}/i);
  expect(readMockupInput(SAMPLE_FIXTURES, 'todo-v2-mockup.png')).toMatchObject({ width: 480, height: 320 });
});
