import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';

import { runCli } from '../../src/cli/main.js';
import { createReviewCommand } from '../../src/cli/review.js';
import { renderModelsSectionYaml } from '../../src/config/models.js';
import { openEventLogReadOnly } from '../../src/event-log/open.js';
import { createRecordingCodeHost, type PullRequest } from '../../src/ports/code-host.js';
import { createFakePlatform, createLinuxPlatform, type Platform } from '../../src/ports/platform.js';
import { createRecordingTicketSource } from '../../src/ports/ticket-source.js';
import type { StepRequest, WorkerRuntime } from '../../src/worker-runtime/types.js';
import { openRunFolder } from '../../src/run-folder/folder.js';
import { parseEnvelope, type CliRun } from '../support/cli-harness.js';
import { createFakeDeps } from '../support/fake-deps.js';
import { catalogSpy, probe } from '../support/preflight.js';
import { git, snapshotRepo } from '../support/work-repo.js';

const URL_7 = 'https://github.com/owner/app/pull/7';
const saved = { FACTORY_HOME: process.env.FACTORY_HOME, HOME: process.env.HOME };

let home = '';
let checkout = '';
let headSha = '';
let deps = createFakeDeps();
let host = createRecordingCodeHost({});
let tickets = createRecordingTicketSource({ tickets: {} });
const installs: string[] = [];
const requests: StepRequest[] = [];
let replies: string[] = [];
let redGates: string[] = [];
/** A file the scripted reviewer writes into its worktree. */
let reviewerWrites = '';
let filterWrites = '';
let costs: number[] = [];
let clipboard = createFakePlatform();
/** Replaces the fake clipboard when set. */
let platformOf: ((warn: (message: string) => void) => Platform) | undefined;

const APPROVE = '{"verdict":"approve","criteria":[{"ac":1,"status":"met"}],"findings":[]}';
const UNMET_SECOND =
  '{"verdict":"changes_requested","criteria":[{"ac":1,"status":"met"},{"ac":2,"status":"unmet"},{"ac":3,"status":"met"}],"findings":[{"severity":"blocking","file":"src/todos.ts","line":19,"text":"The date is not saved."}]}';
const THREE = '- Shows a due date\n- Saves the due date\n- Clears the due date';

const runtime: WorkerRuntime = {
  id: 'fake-worker',
  capabilities: () => ({ resume: false, readOnly: true, structuredOutput: true }),
  detectVersion: async () => '0',
  start: (request) => {
    requests.push(request);
    if (reviewerWrites !== '') write(join(request.cwd, reviewerWrites), 'written\n');
    if (filterWrites !== '' && request.stepId === 'filter-1') write(join(request.cwd, filterWrites), 'written\n');
    return {
      events: (async function* () {})(),
      result: Promise.resolve({ exitReason: 'ok', rawText: replies.shift() ?? APPROVE, durationMs: 1, processes: [], costUsd: costs.shift() }),
      kill: async () => {},
    };
  },
};

function write(path: string, text: string): void {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text);
}

let template = '';
let templateHead = '';

/** `origin.git`, a local bare repo with PR 7, and a checkout of it. Spawning git is most of the setup, so it runs once. */
beforeAll(() => {
  template = realpathSync.native(mkdtempSync(join(tmpdir(), 'factory-review-template-')));
  const origin = join(template, 'origin.git');
  checkout = join(template, 'work', 'app');
  mkdirSync(checkout, { recursive: true });
  git(checkout, 'init', '-q', '-b', 'main');
  write(join(checkout, 'package.json'), '{"name":"app","scripts":{"lint":"x","typecheck":"x","test":"x"}}\n');
  write(join(checkout, 'package-lock.json'), '');
  git(checkout, 'add', '.');
  git(checkout, 'commit', '-q', '-m', 'first');
  git(template, 'init', '-q', '--bare', origin);
  git(checkout, 'push', '-q', origin, 'main');
  git(checkout, 'checkout', '-q', '-b', 'pr');
  write(join(checkout, 'src/due.ts'), 'export const due = 1;\n');
  // 30 lines, the last three empty.
  write(join(checkout, 'src/todos.ts'), `${Array.from({ length: 30 }, (_, i) => (i < 27 ? `// ${i}` : '')).join('\n')}\n`);
  git(checkout, 'add', '.');
  git(checkout, 'commit', '-q', '-m', 'second');
  templateHead = git(checkout, 'rev-parse', 'HEAD');
  git(checkout, 'push', '-q', origin, 'HEAD:refs/pull/7/head');
  git(checkout, 'checkout', '-q', 'main');
  git(checkout, 'branch', '-q', '-D', 'pr');
  git(checkout, 'remote', 'add', 'origin', 'https://github.com/owner/app.git');
  write(join(checkout, 'notes.txt'), 'untracked\n');
});

afterAll(() => {
  rmSync(template, { recursive: true, force: true });
});

/** A throwaway home, and a checkout whose `https://github.com/owner/app.git` origin is a local bare repo with PR 7. */
beforeEach(() => {
  home = realpathSync.native(mkdtempSync(join(tmpdir(), 'factory-review-')));
  process.env.FACTORY_HOME = home;
  process.env.HOME = home;
  write(join(home, '.factory-dev-home'), 'factory dev home marker\n');
  write(join(home, 'config.yaml'), `version: 1\n\n${renderModelsSectionYaml()}\n`);
  const origin = join(home, 'origin.git');
  // Only the profile that reads this file sees the rewrite: the fetch does, the origin match does not.
  write(join(home, '.gitconfig'), `[url "${origin}"]\n\tinsteadOf = https://github.com/owner/app.git\n`);
  cpSync(template, home, { recursive: true, preserveTimestamps: true });
  checkout = join(home, 'work', 'app');
  headSha = templateHead;
  write(
    join(home, 'repos', 'app.yaml'),
    'match:\n  origin: https://github.com/owner/app.git\nbase_branch: main\npackage_manager: npm\ninstall: npm ci\ngates_cwd: .\ngates:\n  lint: npm run lint\n  typecheck: npm run typecheck\n  test: npm test\n',
  );
  installs.length = 0;
  requests.length = 0;
  replies = [];
  redGates = [];
  reviewerWrites = '';
  filterWrites = '';
  costs = [];
  clipboard = createFakePlatform();
  platformOf = undefined;
  deps = createFakeDeps();
});

afterEach(() => {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  rmSync(home, { recursive: true, force: true });
});

function script(pull: Partial<PullRequest> = {}, key = 'FE-123', acceptanceCriteria = '- Shows a due date'): void {
  host = createRecordingCodeHost({
    pullRequests: {
      'owner/app#7': { number: 7, title: 'FE-123 Add due dates', url: URL_7, headBranch: 'due-dates', headSha, baseRef: 'main', body: '', ...pull },
    },
  });
  tickets = createRecordingTicketSource({
    tickets: { [key]: { key, summary: 'Due dates', description: '`src/due.ts`', acceptanceCriteria, status: 'To Do' } },
  });
}

async function review(...args: string[]): Promise<CliRun> {
  let stdout = '';
  let stderr = '';
  const command = createReviewCommand({
    deps,
    codeHost: host,
    platform: platformOf ?? (() => clipboard),
    source: tickets,
    probe: probe(),
    loadCatalog: catalogSpy().loadCatalog,
    installRun: (_command, { cwd }) => {
      installs.push(cwd);
      return Promise.resolve({ exitCode: 0 });
    },
    runtime: () => runtime,
    gateRun: (gate) => Promise.resolve({ exitCode: redGates.includes(gate) ? 1 : 0, output: '', timedOut: false }),
    cost: { rateTable: {}, minutes: 30, expectedUsage: [] },
  });
  const exitCode = await runCli({
    processVersion: 'v22.13.0',
    runGitVersion: async () => 'git version 2.40.0',
    packageVersion: '0.0.0-test',
    cwd: checkout,
    commands: { review: command },
    argv: ['review', ...args, '--json'],
    stdout: (text) => {
      stdout += text;
    },
    stderr: (text) => {
      stderr += text;
    },
  });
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

const runs = () => query('SELECT run_id, ticket, flow, status FROM runs ORDER BY rowid');
const folderOf = (runId: unknown) => openRunFolder(process.env, { repo: 'app', ticket: URL_7 }).run(String(runId));
const errorOf = (result: CliRun) => (parseEnvelope(result) as unknown as { errors: Array<Record<string, string>> }).errors[0];
const worktreeOf = (result: CliRun) => String((parseEnvelope(result) as unknown as { data: { worktree: string } }).data.worktree);

describe('factory review <url>', () => {
  test('stores the ticket and pull request, and records flow F with the PR URL as the run key', async () => {
    script();
    const result = await review(URL_7);
    expect(result.exitCode, result.stdout).toBe(0);
    const [run] = runs();
    expect(run).toMatchObject({ ticket: 'https://github.com/owner/app/pull/7', flow: 'F', status: 'passed' });
    const folder = folderOf(run?.run_id);
    expect(folder.path).toContain('/app/pr-7/runs/');
    expect(JSON.parse(readFileSync(folder.ticket.path, 'utf8')).ticket.key).toBe('FE-123');
    expect(JSON.parse(readFileSync(folder.pullRequest.path, 'utf8'))).toMatchObject({ number: 7, baseRef: 'main', ticketKey: 'FE-123' });
    expect(JSON.parse(String(query("SELECT payload_json FROM events WHERE type = 'route'")[0]?.payload_json))).toMatchObject({
      flow: 'F',
      rule: 'command:review',
    });
  });

  test('takes the key from the body when the title and branch have none', async () => {
    script({ title: 'Add due dates', body: 'Fixes FE-9' }, 'FE-9', ' ');
    expect(errorOf(await review(URL_7))?.code).toBe('criteria_empty');
    expect(tickets.calls).toEqual([{ method: 'fetchTicket', key: 'FE-9' }]);
  });

  test('--ticket overrides the key in the title', async () => {
    script({}, 'FE-9', ' ');
    expect(errorOf(await review(URL_7, '--ticket', 'FE-9'))?.code).toBe('criteria_empty');
    expect(tickets.calls).toEqual([{ method: 'fetchTicket', key: 'FE-9' }]);
  });

  test('with no key stops needs_human before any worktree, and --ticket then replaces that run', async () => {
    script({ title: 'Add due dates' });
    const stopped = await review(URL_7);
    expect(stopped.exitCode).toBe(1);
    expect(errorOf(stopped)?.code).toBe('ticket_not_linked');
    expect(runs()).toMatchObject([{ status: 'needs_human' }]);
    expect(query("SELECT id FROM events WHERE type = 'worktree_created'")).toEqual([]);
    expect(query('SELECT COUNT(*) AS n FROM steps')[0]?.n).toBe(0);
    expect(installs).toEqual([]);

    const second = await review(URL_7, '--ticket', 'FE-123');
    expect(second.exitCode, second.stdout).toBe(0);
    expect(runs()).toMatchObject([{ status: 'abandoned' }, { status: 'passed' }]);
  });

  test.each(['https://github.com/owner/app/issues/7', 'https://gitlab.com/owner/app/pull/7', '7'])('refuses %s', async (url) => {
    script();
    const result = await review(url);
    expect(result.exitCode).toBe(2);
    expect(errorOf(result)?.code).toBe('pull_request_url_invalid');
  });

  test('refuses a pull request of another repo', async () => {
    script();
    const result = await review('https://github.com/owner/other/pull/7');
    expect(result.exitCode).toBe(2);
    expect(errorOf(result)?.code).toBe('pull_request_repo_mismatch');
    expect(host.calls).toEqual([]);
  });

  test('checks out the head in its own worktree, installs once and leaves the checkout as it was', async () => {
    script();
    const before = snapshotRepo(checkout);
    const result = await review(URL_7);
    const worktree = worktreeOf(result);
    expect(git(worktree, 'rev-parse', 'HEAD')).toBe(headSha);
    expect(installs).toEqual([worktree]);
    expect(snapshotRepo(checkout)).toEqual(before);
  });

  test('refuses a head that already has a passed review, and names its review.md; a moved head starts a new run', async () => {
    script();
    await review(URL_7);
    const old = String(runs()[0]?.run_id);

    const again = await review(URL_7);
    expect(again.exitCode).toBe(2);
    expect(errorOf(again)?.code).toBe('review_exists');
    expect(errorOf(again)?.message).toContain(join('pr-7', 'runs', old, 'review.md'));
    expect(runs()).toHaveLength(1);

    git(checkout, 'checkout', '-q', '-b', 'moved', headSha);
    write(join(checkout, 'src/more.ts'), 'export const more = 2;\n');
    git(checkout, 'add', 'src/more.ts');
    git(checkout, 'commit', '-q', '-m', 'third');
    headSha = git(checkout, 'rev-parse', 'HEAD');
    git(checkout, 'push', '-q', join(home, 'origin.git'), '+HEAD:refs/pull/7/head');
    git(checkout, 'checkout', '-q', 'main');
    script();
    expect((await review(URL_7)).exitCode).toBe(0);
    expect(runs()).toMatchObject([{ status: 'passed' }, { status: 'passed' }]);
  });

  test('a run folder that cannot be created leaves a refused run', async () => {
    script();
    mkdirSync(join(home, 'runs', 'app', 'pr-7', '.git'), { recursive: true });
    const result = await review(URL_7);
    expect(result.exitCode).toBe(2);
    expect(errorOf(result)?.code).toBe('run_folder_invalid');
    expect(runs()).toMatchObject([{ status: 'refused' }]);
    expect(query("SELECT json_extract(payload_json, '$.next') AS next FROM events WHERE type = 'run_stop'")).toEqual([
      { next: 'Move the checkout out of the run folder, then run the command again.' },
    ]);
  });

  test('a head origin does not have leaves a refused run and no worktree', async () => {
    script();
    git(join(home, 'origin.git'), 'update-ref', '-d', 'refs/pull/7/head');
    const result = await review(URL_7);
    expect(result.exitCode).toBe(2);
    expect(errorOf(result)?.code).toBe('pull_request_fetch_failed');
    expect(runs()).toMatchObject([{ status: 'refused' }]);
    expect(existsSync(join(home, 'cache', 'worktrees', 'app', 'pr-7'))).toBe(false);
  });
});

describe('factory review: gates and the criteria check', () => {
  const reviewRows = () => query("SELECT item, ok, note FROM check_rows WHERE gate = 'review' ORDER BY id");

  test('red lint and test gates store three gate rows, stop nothing and still review', async () => {
    script();
    redGates = ['npm run lint', 'npm test'];
    const result = await review(URL_7);
    expect(result.exitCode, result.stdout).toBe(0);
    expect(query("SELECT item, ok FROM check_rows WHERE item LIKE 'gates.%' ORDER BY id")).toEqual([
      { item: 'gates.lint', ok: 0 },
      { item: 'gates.typecheck', ok: 1 },
      { item: 'gates.test', ok: 0 },
    ]);
    expect(requests[0]?.prompt).toContain('gates.test: failed (exit 1)');
    expect(runs()).toMatchObject([{ status: 'passed' }]);
  });

  test('one read-only review-1 step gets the numbered criteria and the diff of the pull request', async () => {
    script({}, 'FE-123', THREE);
    const result = await review(URL_7);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ stepId: 'review-1', role: 'reviewer', readOnly: true });
    expect(requests[0]?.prompt).toContain('ac-1: Shows a due date\nac-2: Saves the due date\nac-3: Clears the due date\n');
    const [run] = runs();
    const patch = join(folderOf(run?.run_id).path, 'evidence', 'diff.patch');
    expect(requests[0]?.prompt).toContain(patch);
    expect(readFileSync(patch, 'utf8')).toContain('+export const due = 1;');
    expect(git(worktreeOf(result), 'status', '--porcelain')).toBe('');
  });

  test('an unmet criterion is a failed ac-2 row, and the finding keeps its file and line', async () => {
    script({}, 'FE-123', THREE);
    replies = [UNMET_SECOND, '{"findings":[{"finding":1,"decision":"keep","reason":"Real."}]}'];
    expect((await review(URL_7)).exitCode).toBe(0);
    expect(reviewRows()).toEqual([
      { item: 'ac-1', ok: 1, note: null },
      { item: 'ac-2', ok: 0, note: 'unmet' },
      { item: 'ac-3', ok: 1, note: null },
    ]);
    expect(JSON.parse(String(query("SELECT payload_json FROM events WHERE type = 'review'")[0]?.payload_json))).toMatchObject({
      outcome: 'changes_requested',
      findings: [{ file: 'src/todos.ts', line: 19 }],
    });
  });

  test('a reviewer that writes a file ends the run as breach', async () => {
    script();
    reviewerWrites = 'src/sneaky.ts';
    const result = await review(URL_7);
    expect(result.exitCode).toBe(3);
    expect(errorOf(result)?.code).toBe('review_breach');
    expect(runs()).toMatchObject([{ status: 'breach' }]);
  });

  test('empty criteria stop needs_human before any model call', async () => {
    script({}, 'FE-123', '  ');
    const result = await review(URL_7);
    expect(result.exitCode).toBe(1);
    expect(errorOf(result)).toMatchObject({ code: 'criteria_empty' });
    expect(errorOf(result)?.message).toContain('What should be true when this ticket is done?');
    expect(runs()).toMatchObject([{ status: 'needs_human' }]);
    expect(requests).toEqual([]);
  });

  test('a malformed reply twice stops as needs_human', async () => {
    script();
    replies = ['not json', 'still not json'];
    const result = await review(URL_7);
    expect(result.exitCode).toBe(1);
    expect(errorOf(result)?.code).toBe('review_stopped');
    expect(query('SELECT exit_reason FROM steps ORDER BY attempt')).toEqual([{ exit_reason: 'malformed' }, { exit_reason: 'schema_invalid' }]);
    expect(runs()).toMatchObject([{ status: 'needs_human' }]);
    expect(query("SELECT json_extract(payload_json, '$.next') AS next FROM events WHERE type = 'run_stop'")).toEqual([{ next: `Run factory review ${URL_7} again.` }]);
  });
});

describe('factory review: the second-model filter', () => {
  const findings = (...places: Array<[string, number]>) =>
    JSON.stringify({
      verdict: 'changes_requested',
      criteria: [{ ac: 1, status: 'unmet' }],
      findings: places.map(([file, line], index) => ({ severity: 'blocking', file, line, text: `Problem ${index + 1}.` })),
    });
  const decisions = (...rows: Array<[number, string, string]>) =>
    JSON.stringify({ findings: rows.map(([finding, decision, reason]) => ({ finding, decision, reason })) });
  const filtered = () => JSON.parse(String(query("SELECT payload_json FROM events WHERE type = 'review_filter'")[0]?.payload_json)).findings;
  const report = () => readFileSync(folderOf(runs()[0]?.run_id).report.path, 'utf8');

  test('keeps, marks and drops findings as filter-1 says, and report.md lists only the dropped one', async () => {
    script();
    replies = [
      findings(['src/due.ts', 1], ['src/todos.ts', 30], ['src/todos.ts', 2]),
      decisions([1, 'keep', 'The line shows it.'], [2, 'low_confidence', 'Hard to tell.'], [3, 'drop', 'The code is fine.']),
    ];
    const result = await review(URL_7);
    expect(result.exitCode, result.stdout).toBe(0);
    expect(requests[1]).toMatchObject({ stepId: 'filter-1', role: 'filter', model: 'gpt-5.3-codex-high', readOnly: true });
    expect(requests[1]?.prompt).toContain('2. src/todos.ts:30 [blocking] Problem 2.');
    expect(requests[1]?.prompt).toContain('diff.patch');
    expect(filtered()).toMatchObject([
      { text: 'Problem 1.', decision: 'keep', reason: 'The line shows it.' },
      { text: 'Problem 2.', decision: 'low_confidence', reason: 'Hard to tell.' },
      { text: 'Problem 3.', decision: 'drop', reason: 'The code is fine.' },
    ]);
    expect(report()).toContain('## Dropped findings\n\n- [blocking] src/todos.ts:2 Problem 3. (dropped: The code is fine.)\n');
    expect(report()).not.toContain('Problem 1.');
  });

  test('code drops a line past the end, a missing file and a directory, whatever the filter says', async () => {
    script();
    replies = [
      findings(['src/todos.ts', 999], ['src/due.ts', 1], ['src/gone.ts', 1], ['src', 1], ['src/todos.ts', 31]),
      decisions([1, 'keep', 'Real.'], [2, 'keep', 'Real.'], [3, 'keep', 'Real.'], [9, 'keep', 'No such finding.']),
    ];
    expect((await review(URL_7)).exitCode).toBe(0);
    expect(requests[1]?.prompt).not.toContain('src/todos.ts:999');
    expect(filtered().map((row: { decision: string; reason: string }) => [row.decision, row.reason])).toEqual([
      ['drop', 'no such line'],
      ['keep', 'Real.'],
      ['drop', 'no such line'],
      ['drop', 'no such line'],
      ['drop', 'no such line'],
    ]);
  });

  test('a reply without a decision for a finding is asked for once more', async () => {
    script();
    replies = [findings(['src/due.ts', 1]), decisions([7, 'keep', 'Other.']), decisions([1, 'keep', 'Real.'])];
    expect((await review(URL_7)).exitCode).toBe(0);
    expect(query("SELECT exit_reason FROM steps WHERE step = 'filter-1' ORDER BY attempt")).toEqual([
      { exit_reason: 'malformed' },
      { exit_reason: 'ok' },
    ]);
    expect(filtered()).toMatchObject([{ decision: 'keep' }]);
  });

  test('a filter step that writes a file ends the run as breach', async () => {
    script();
    replies = [findings(['src/due.ts', 1]), decisions([1, 'keep', 'Real.'])];
    filterWrites = 'src/sneaky.ts';
    expect((await review(URL_7)).exitCode).toBe(3);
    expect(runs()).toMatchObject([{ status: 'breach' }]);
  });

  test('the costs of review-1 and filter-1 together reach the $2 cap of flow F', async () => {
    script();
    replies = [findings(['src/due.ts', 1]), decisions([1, 'keep', 'Real.'])];
    costs = [1.5, 0.6];
    const result = await review(URL_7);
    expect(result.exitCode).toBe(1);
    expect(runs()).toMatchObject([{ status: 'budget' }]);
  });

  test('refuses a filter model equal to the reviewer model', async () => {
    script();
    const config = renderModelsSectionYaml().replace(/(filter:\n.*\n\s+model: )"[^"]+"\n\s+family: "gpt"/, '$1"claude-opus-5-5-high"\n    family: "claude"');
    write(join(home, 'config.yaml'), `version: 1\n\n${config}\n`);
    const result = await review(URL_7);
    expect(result.exitCode).toBe(2);
    expect(errorOf(result)?.code).toBe('filter_equals_reviewer');
    expect(requests).toEqual([]);
    expect(runs()).toMatchObject([{ status: 'refused' }]);
  });
});

describe('factory review: the draft', () => {
  const UNMET = [
    '{"verdict":"changes_requested","criteria":[{"ac":1,"status":"met","file":"src/due.ts","line":1},{"ac":2,"status":"unmet","file":"src/todos.ts","line":999},{"ac":3,"status":"unmet"}],"findings":[{"severity":"blocking","file":"src/todos.ts","line":19,"text":"The date is not saved.\\n## Gates"},{"severity":"minor","file":"src/due.ts","line":1,"text":"Unsure."},{"severity":"minor","file":"src/due.ts","line":1,"text":"Wrong."}]}',
    '{"findings":[{"finding":1,"decision":"keep","reason":"Real."},{"finding":2,"decision":"low_confidence","reason":"Maybe."},{"finding":3,"decision":"drop","reason":"No."}]}',
  ];
  const draftOf = () => folderOf(runs()[0]?.run_id).review.path;

  /** `git` and `gh` on PATH that note their arguments first. The real git still runs. */
  function recordCommands(): { log: () => string; restore: () => void } {
    const bin = join(home, 'bin');
    const file = join(home, 'commands.log');
    const path = process.env.PATH ?? '';
    const real = path.split(':').map((dir) => join(dir, 'git')).find((candidate) => existsSync(candidate));
    write(join(bin, 'git'), `#!/bin/sh\necho "git $*" >> '${file}'\nexec '${real}' "$@"\n`);
    write(join(bin, 'gh'), `#!/bin/sh\necho "gh $*" >> '${file}'\nexit 1\n`);
    chmodSync(join(bin, 'git'), 0o755);
    chmodSync(join(bin, 'gh'), 0o755);
    process.env.PATH = `${bin}:${path}`;
    return {
      log: () => readFileSync(file, 'utf8'),
      restore: () => {
        process.env.PATH = path;
      },
    };
  }

  test('passes with review.md at 0600, copied to the clipboard once, and writes to no host', async () => {
    script({}, 'FE-123', THREE);
    replies = [...UNMET];
    const commands = recordCommands();
    let result: CliRun;
    try {
      result = await review(URL_7);
    } finally {
      commands.restore();
    }
    expect(result.exitCode, result.stdout).toBe(0);
    expect(runs()).toMatchObject([{ status: 'passed' }]);
    const draft = readFileSync(draftOf(), 'utf8');
    expect(statSync(draftOf()).mode & 0o777).toBe(0o600);
    expect(draft).toContain('- Suggested verdict: request changes\n');
    expect(draft).toContain(
      '## Acceptance criteria\n\n- ac-1: met (src/due.ts:1) Shows a due date\n- ac-2: not met (src/todos.ts:999, no such line at the head) Saves the due date\n- ac-3: not met (no evidence given) Clears the due date\n',
    );
    expect(draft).toContain('## Gates\n\n- lint: passed (exit 0)\n- typecheck: passed (exit 0)\n- test: passed (exit 0)\n');
    expect(draft).toContain(
      '## Findings\n\n- [blocking] src/todos.ts:19 The date is not saved. ## Gates\n- [minor] (low confidence) src/due.ts:1 Unsure.\n\n---\n',
    );
    expect(draft).not.toContain('Wrong.');
    expect(draft.endsWith('Drafted by the factory. Not posted: nothing was sent to the pull request.\n')).toBe(true);
    expect(clipboard.clipboardWrites).toEqual([draft]);
    const json = folderOf(runs()[0]?.run_id).reviewJson.path;
    expect(statSync(json).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(json, 'utf8'))).toMatchObject({
      outcome: 'changes_requested',
      criteria: [{ ac: 1, evidenceFound: true }, { ac: 2, evidenceFound: false }, { ac: 3, evidenceFound: false }],
      findings: [{ decision: 'keep' }, { decision: 'low_confidence' }, { decision: 'drop' }],
    });

    expect(host.calls.map((call) => call.method)).toEqual(['fetchPullRequest']);
    expect(tickets.calls.map((call) => call.method)).toEqual(['fetchTicket']);
    expect(commands.log()).toContain('git ');
    expect(commands.log()).not.toMatch(/\bpush\b|^gh /m);
    expect(requests.map((request) => request.readOnly)).toEqual([true, true]);
  });

  test.each([
    [
      'a clipboard that throws',
      (): Platform => ({ ...createFakePlatform(), clipboard: { read: () => Promise.resolve(''), write: () => Promise.reject(new Error('pbcopy failed.')) } }),
      'The review was not copied to the clipboard: pbcopy failed.',
    ],
    [
      'Linux without a clipboard tool',
      (warn: (message: string) => void) => createLinuxPlatform({ pathEnv: '', warn }),
      'No clipboard tool on PATH (wl-copy or xclip); skipping clipboard copy.',
    ],
  ])('%s still passes, with a warning in the report', async (_name, platform, warning) => {
    script();
    platformOf = platform;
    const result = await review(URL_7);
    expect(result.exitCode, result.stdout).toBe(0);
    expect(runs()).toMatchObject([{ status: 'passed' }]);
    expect(readFileSync(folderOf(runs()[0]?.run_id).report.path, 'utf8')).toContain(`## Warnings\n\n- ${warning}\n`);
  });

  test('a run that ends budget drafts nothing and copies nothing', async () => {
    script();
    costs = [2.5];
    expect((await review(URL_7)).exitCode).toBe(1);
    expect(runs()).toMatchObject([{ status: 'budget' }]);
    expect(existsSync(draftOf())).toBe(false);
    expect(clipboard.clipboardWrites).toEqual([]);
    expect(host.calls.map((call) => call.method)).toEqual(['fetchPullRequest']);
  });
});
