import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { runCli } from '../../src/cli/main.js';
import { createReviewCommand } from '../../src/cli/review.js';
import { renderModelsSectionYaml } from '../../src/config/models.js';
import { openEventLog, openEventLogReadOnly } from '../../src/event-log/open.js';
import { createRecordingCodeHost, type PullRequest } from '../../src/ports/code-host.js';
import { createRecordingTicketSource } from '../../src/ports/ticket-source.js';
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

function write(path: string, text: string): void {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, text);
}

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

  checkout = join(home, 'work', 'app');
  mkdirSync(checkout, { recursive: true });
  git(checkout, 'init', '-q', '-b', 'main');
  write(join(checkout, 'package.json'), '{"name":"app","scripts":{"lint":"x","typecheck":"x","test":"x"}}\n');
  write(join(checkout, 'package-lock.json'), '');
  git(checkout, 'add', '.');
  git(checkout, 'commit', '-q', '-m', 'first');
  git(home, 'init', '-q', '--bare', origin);
  git(checkout, 'push', '-q', origin, 'main');
  git(checkout, 'checkout', '-q', '-b', 'pr');
  write(join(checkout, 'src/due.ts'), 'export const due = 1;\n');
  git(checkout, 'add', '.');
  git(checkout, 'commit', '-q', '-m', 'second');
  headSha = git(checkout, 'rev-parse', 'HEAD');
  git(checkout, 'push', '-q', origin, 'HEAD:refs/pull/7/head');
  git(checkout, 'checkout', '-q', 'main');
  git(checkout, 'branch', '-q', '-D', 'pr');
  git(checkout, 'remote', 'add', 'origin', 'https://github.com/owner/app.git');
  write(join(checkout, 'notes.txt'), 'untracked\n');
  write(
    join(home, 'repos', 'app.yaml'),
    'match:\n  origin: https://github.com/owner/app.git\nbase_branch: main\npackage_manager: npm\ninstall: npm ci\ngates_cwd: .\ngates:\n  lint: npm run lint\n  typecheck: npm run typecheck\n  test: npm test\n',
  );
  installs.length = 0;
  deps = createFakeDeps();
});

afterEach(() => {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  rmSync(home, { recursive: true, force: true });
});

function script(pull: Partial<PullRequest> = {}, key = 'FE-123'): void {
  host = createRecordingCodeHost({
    pullRequests: {
      'owner/app#7': { number: 7, title: 'FE-123 Add due dates', url: URL_7, headBranch: 'due-dates', headSha, baseRef: 'main', body: '', ...pull },
    },
  });
  tickets = createRecordingTicketSource({
    tickets: { [key]: { key, summary: 'Due dates', description: '`src/due.ts`', acceptanceCriteria: '- Shows a due date', status: 'To Do' } },
  });
}

async function review(...args: string[]): Promise<CliRun> {
  let stdout = '';
  let stderr = '';
  const command = createReviewCommand({
    deps,
    codeHost: host,
    source: tickets,
    probe: probe(),
    loadCatalog: catalogSpy().loadCatalog,
    installRun: (_command, { cwd }) => {
      installs.push(cwd);
      return Promise.resolve({ exitCode: 0 });
    },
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
    expect(run).toMatchObject({ ticket: 'https://github.com/owner/app/pull/7', flow: 'F', status: 'routing' });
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
    script({ title: 'Add due dates', body: 'Fixes FE-9' }, 'FE-9');
    expect((await review(URL_7)).exitCode).toBe(0);
    expect(tickets.calls).toEqual([{ method: 'fetchTicket', key: 'FE-9' }]);
  });

  test('--ticket overrides the key in the title', async () => {
    script({}, 'FE-9');
    expect((await review(URL_7, '--ticket', 'FE-9')).exitCode).toBe(0);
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
    expect(runs()).toMatchObject([{ status: 'abandoned' }, { status: 'routing' }]);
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
    script({ headSha: 'abc1234' });
    const old = seedPassed('abc1234');

    const again = await review(URL_7);
    expect(again.exitCode).toBe(2);
    expect(errorOf(again)?.code).toBe('review_exists');
    expect(errorOf(again)?.message).toContain(join('pr-7', 'runs', old, 'review.md'));
    expect(runs()).toHaveLength(1);

    script();
    expect((await review(URL_7)).exitCode).toBe(0);
    expect(runs()).toMatchObject([{ status: 'passed' }, { status: 'routing' }]);
  });

  test('only reads from the code host and the ticket source', async () => {
    script();
    await review(URL_7);
    expect(host.calls.map((call) => call.method)).toEqual(['fetchPullRequest']);
    expect(tickets.calls.map((call) => call.method)).toEqual(['fetchTicket']);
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

/** A finished review of `head`. Flow F cannot pass through a command yet, so the row is written directly. */
function seedPassed(head: string): string {
  const log = openEventLog({ env: process.env, deps });
  try {
    const { run_id: runId } = log.insertRun({ repo: 'app', ticket: URL_7, flow: 'F', tier: 'T1', base_commit: head, config_hash: 'x', factory_version: '0', status: 'passed' });
    const ticketFolder = openRunFolder(process.env, { repo: 'app', ticket: URL_7 });
    ticketFolder.create();
    const folder = ticketFolder.run(runId);
    folder.create();
    write(folder.pullRequest.path, JSON.stringify({ headSha: head }));
    return runId;
  } finally {
    log.close();
  }
}
