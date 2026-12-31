import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { createResumeCommand } from '../../src/cli/resume.js';
import { createRunCommand } from '../../src/cli/run.js';
import { createStatusCommand } from '../../src/cli/status.js';
import { renderModelsSectionYaml } from '../../src/config/models.js';
import type { GateRunner } from '../../src/gates/gate.js';
import { readListView } from '../../src/inspect/list-view.js';
import { readRun } from '../../src/inspect/read.js';
import { createFakeProcessTable } from '../../src/ports/process-table.js';
import { createFakeBrowserDriver } from '../../src/ports/browser-session.js';
import { createRecordingCodeHost, type DraftPrInput, type PullRequest, type RecordingCodeHost } from '../../src/ports/code-host.js';
import { createFakeSpawner } from '../../src/ports/spawner.js';
import { createRecordingTicketSource } from '../../src/ports/ticket-source.js';
import { createFakeUiBrowser } from '../../src/ports/ui-browser.js';
import type { StepRequest, StepResult, WorkerRuntime } from '../../src/worker-runtime/types.js';
import { createWorktree } from '../../src/worktree/create.js';
import { parseEnvelope, runCapture, type CliRun } from '../support/cli-harness.js';
import { pngOf } from '../support/png.js';
import { catalogSpy, probe } from '../support/preflight.js';
import { capOf, pointEnvAt } from '../support/resume.js';
import { cleanupRunStateTest, injectApproval, runStateFixture, type RunStateFixture } from '../support/run-state.js';
import { git } from '../support/work-repo.js';

const NUMBERS = [1, 2, 3];
const TESTS = NUMBERS.map((n) => `test/p${n}.test.ts`);
const PLAN = [
  '---',
  'allowed_paths: [src/p1.ts, src/p2.ts, src/p3.ts]',
  'deny_paths: []',
  'ac_checks:',
  ...NUMBERS.map((n) => `  - { ac: ${n}, test: "test/p${n}.test.ts::works" }`),
  'open_questions: []',
  'parts:',
  ...NUMBERS.map((n) => `  - { title: Piece ${n}, goal: Make ${n} work., allowed_paths: [src/p${n}.ts], criteria: [${n}] }`),
  '---',
  '',
  '# Plan',
  '',
  'Three pieces.',
  '',
].join('\n');
const TICKET = {
  key: 'FE-123',
  summary: 'Example summary',
  description: 'Example description.',
  acceptanceCriteria: 'Given a run folder, intake writes ticket.json.',
  status: 'To Do',
  labels: ['flow-a'],
};
const DIGEST = '681db3c98a256778211c5b3f18336dfc4f182b05ebd573df3040f4282a1a2ac5';
const COST = { rateTable: {}, minutes: 30, expectedUsage: [] };
const UI_YAML =
  'ui:\n  dev_server: npm run dev\n  url: http://127.0.0.1:5173\n  port: 5173\n  viewports:\n    - { name: phone, width: 40, height: 40 }\n';
const BLANK = pngOf(40, 40, () => [255, 255, 255, 255]);
const BLACK = pngOf(40, 40, () => [0, 0, 0, 255]);

beforeEach(() => {
  vi.stubEnv('FACTORY_HOME', process.env.FACTORY_HOME);
  vi.stubEnv('HOME', process.env.HOME);
});

afterEach(async () => {
  await cleanupRunStateTest();
  vi.unstubAllEnvs();
});

/** An approved plan with three parts, ready for `factory run`. */
function arrange({ mockup = false } = {}): RunStateFixture {
  const state = runStateFixture({ run: { cap_usd_effective: 5 } });
  pointEnvAt(state);
  const { repo, sb } = state.fx;
  writeFileSync(join(repo.path, 'package-lock.json'), '');
  writeFileSync(join(repo.path, 'package.json'), '{"name":"example-frontend","private":true,"scripts":{"lint":"x","typecheck":"x","test":"x"}}\n');
  const yaml = join(sb.home, 'repos', 'example-frontend.yaml');
  writeFileSync(yaml, `${readFileSync(yaml, 'utf8').replace('  test: npm test\n', '  test: npm test\n  test_report: reports/junit.xml\n')}gates_cwd: .\n${mockup ? UI_YAML : ''}`);
  appendFileSync(join(sb.home, 'config.yaml'), `\n${renderModelsSectionYaml()}\n`);
  writeFileSync(join(sb.tmp, '.gitconfig'), '[user]\n\tname = example-dev\n\temail = dev@example.test\n');
  git(repo.path, 'remote', 'add', 'origin', 'https://example.invalid/example-org/example-frontend.git');

  const run = join(state.runFolder, 'runs', 'run-1');
  mkdirSync(join(run, 'context'), { recursive: true });
  writeFileSync(join(run, 'plan.md'), PLAN);
  writeFileSync(join(run, 'context', 'pack.json'), JSON.stringify({ criteria: NUMBERS.map((ac) => ({ ac, text: `Criterion ${ac}` })), protected_globs: [] }));
  const path = join(run, 'context', 'mockup.png');
  if (mockup) writeFileSync(path, BLANK);
  const image = { path, sha256: createHash('sha256').update(BLANK).digest('hex'), width: 40, height: 40, viewport: 'phone' };
  writeFileSync(join(run, 'ticket.json'), JSON.stringify({ ticket: TICKET, hash: { algorithm: 'sha256', digest: DIGEST }, ...(mockup && { mockup: image }) }));
  injectApproval(state);
  createWorktree(state.fx.options());
  const exclude = git(state.worktree, 'rev-parse', '--path-format=absolute', '--git-path', 'info/exclude');
  mkdirSync(dirname(exclude), { recursive: true });
  appendFileSync(exclude, 'reports/\n');
  state.arrange('awaiting_approval');
  return state;
}

/** What a step does instead of the default. Returned fields replace those of a clean result. */
type Script = (request: StepRequest, put: (path: string, text: string) => void) => Partial<StepResult> | undefined;

/** By default each step does its part's work: its tests, then its source file, then an approval. */
function scripted(script: Script) {
  const requests: StepRequest[] = [];
  const runtime: WorkerRuntime = {
    id: 'test-parts',
    capabilities: () => ({ resume: true, readOnly: true, structuredOutput: true }),
    detectVersion: () => Promise.resolve('0'),
    start(request) {
      requests.push(request);
      const put = (path: string, text: string): void => {
        mkdirSync(dirname(join(request.cwd, path)), { recursive: true });
        writeFileSync(join(request.cwd, path), text);
      };
      const n = Number(/^p(\d)-/.exec(request.stepId)?.[1]);
      const own = script(request, put);
      if (own === undefined && request.stepId.endsWith('write_tests')) put(`test/p${n}.test.ts`, `// test ${n}\n`);
      if (own === undefined && request.stepId.endsWith('build')) put(`src/p${n}.ts`, 'ok\n');
      const parsed = request.role === 'reviewer' ? { verdict: 'approve', criteria: [{ ac: n, status: 'met' }], findings: [] } : undefined;
      const result: StepResult = { exitReason: 'ok', rawText: '', parsed, sessionId: `session-${request.stepId}`, costUsd: 0.5, durationMs: 0, processes: [], ...own };
      return { events: (async function* () {})(), result: Promise.resolve(result), kill: () => Promise.resolve() };
    },
  };
  return { requests, runtime };
}

/** The test gate: every test file that exists needs its source file to say `ok`, as a real suite would. */
const gateRun: GateRunner = (command, { cwd }) => {
  if (command !== 'npm test') return Promise.resolve({ exitCode: 0, output: '', timedOut: false });
  const present = NUMBERS.filter((n) => existsSync(join(cwd, `test/p${n}.test.ts`)));
  const passes = (n: number): boolean => existsSync(join(cwd, `src/p${n}.ts`)) && readFileSync(join(cwd, `src/p${n}.ts`), 'utf8').startsWith('ok');
  const cases = present.map((n) => `<testcase name="works" file="test/p${n}.test.ts">${passes(n) ? '' : '<failure/>'}</testcase>`);
  mkdirSync(join(cwd, 'reports'), { recursive: true });
  writeFileSync(join(cwd, 'reports', 'junit.xml'), `<testsuites>${cases.join('')}</testsuites>`);
  return Promise.resolve({ exitCode: present.every(passes) ? 0 : 1, output: '', timedOut: false });
};

function writableHost(options: Parameters<typeof createRecordingCodeHost>[0] = {}): RecordingCodeHost {
  const host = createRecordingCodeHost(options);
  for (const method of ['push', 'openDraftPr', 'linkStack'] as const) host.allow(method);
  return host;
}

/** `factory run FE-123`, or `factory resume FE-123` with `args`. */
async function drive(state: RunStateFixture, script: Script = () => undefined, resume?: readonly string[], shots: readonly Buffer[] = [BLANK], codeHost = writableHost()) {
  const { runtime, requests } = scripted(script);
  let shot = 0;
  const browser = createFakeUiBrowser({ write: (path) => writeFileSync(path, shots[Math.min(shot++, shots.length - 1)] ?? BLANK) });
  const pages = createFakeBrowserDriver();
  const common = {
    codeHost,
    deps: state.fx.deps,
    installRun: () => Promise.resolve({ exitCode: 0 }),
    gateRun,
    ui: { spawner: createFakeSpawner({ open: true }), browser, pages },
    cost: COST,
  };
  const commands = {
    run: createRunCommand({ ...common, runtime: () => runtime, pages, source: createRecordingTicketSource({ tickets: { 'FE-123': TICKET } }), probe: probe(), loadCatalog: catalogSpy().loadCatalog }),
    resume: createResumeCommand({ ...common, runtime }),
  };
  const argv = resume === undefined ? ['run', 'FE-123', '--json'] : ['resume', 'FE-123', ...resume, '--json'];
  const result = await runCapture(argv, { cwd: state.fx.repo.path, commands });
  return { result, requests, steps: requests.map(({ stepId }) => stepId), codeHost };
}

const errorOf = (result: CliRun) => parseEnvelope(result).errors[0];
const payloads = (state: RunStateFixture, type: string): unknown[] =>
  state.rows('SELECT payload_json FROM events WHERE type = ? ORDER BY id', type).map((row) => JSON.parse(String(row.payload_json)));
/** The commits on top of the base, oldest first: the subject, then the files. */
const commits = (state: RunStateFixture): string[][] => {
  const { base_commit: base } = payloads(state, 'worktree_created')[0] as { base_commit: string };
  const ids = git(state.worktree, 'rev-list', '--reverse', `${base}..HEAD`).split('\n').filter((id) => id !== '');
  return ids.map((id) => git(state.worktree, 'show', '--name-only', '--format=%s', id).split('\n').filter((line) => line !== ''));
};
const COMMITS = NUMBERS.map((n) => [`feat(FE-123): Piece ${n} (part ${n} of 3)`, `src/p${n}.ts`, `test/p${n}.test.ts`]);
const METHODS = ['push', 'push', 'push', 'openDraftPr', 'openDraftPr', 'openDraftPr', 'linkStack'];
const stepsOf = (n: number): string[] => ['write_tests', 'build', 'review-1'].map((step) => `p${n}-${step}`);

// Each test drives real git worktrees for three parts, which takes about 5 s on the macOS runner.
vi.setConfig({ testTimeout: 30_000 });

describe('a plan with several parts (FAC-329)', () => {
  test('is built, reviewed and committed part by part', async () => {
    const state = arrange();
    const seen: string[][] = [];

    const { result, requests, steps, codeHost } = await drive(state, ({ stepId, cwd }) => {
      if (stepId.endsWith('build')) seen.push(TESTS.filter((path) => existsSync(join(cwd, path))));
      return undefined;
    });

    expect(result.exitCode, result.stderr).toBe(0);
    expect(steps).toEqual(NUMBERS.flatMap(stepsOf));
    expect(commits(state)).toEqual(COMMITS);
    // A part's tests are written when it starts, not before.
    expect(seen).toEqual([['test/p1.test.ts'], ['test/p1.test.ts', 'test/p2.test.ts'], TESTS]);
    const ids = git(state.worktree, 'rev-list', '--reverse', '-3', 'HEAD').split('\n');
    expect(payloads(state, 'part_committed')).toEqual(NUMBERS.map((n, index) => ({ part: n, title: `Piece ${n}`, commit: ids[index] })));
    expect(codeHost.calls.map(({ method }) => method)).toEqual(METHODS);

    const second = requests.find(({ stepId }) => stepId === 'p2-build');
    expect(second?.resumeSessionId).toBeUndefined();
    expect(second?.prompt).toContain('Allowed paths: src/p2.ts.');
    expect(second?.prompt).toContain('Build only part 2 of 3: Piece 2. Goal: Make 2 work.');
    expect(second?.prompt).toContain('criterion 2: test/p2.test.ts::works\nAlready built and committed: 1. Piece 1.');
    expect(requests.find(({ stepId }) => stepId === 'p2-review-1')?.prompt).toContain('The diff is part 2 of 3 (Piece 2) of the plan.');
    // Each part checks its own criterion, and the last one all of them.
    expect(state.rows("SELECT item FROM check_rows WHERE gate = 'ac_check' ORDER BY id").map(({ item }) => item)).toEqual(['ac-1', 'ac-2', 'ac-1', 'ac-2', 'ac-3']);
    // Every review read the diff of its part. The run folder keeps the whole one.
    const patch = readFileSync(join(state.runFolder, 'runs', 'run-1', 'evidence', 'diff.patch'), 'utf8');
    for (const n of NUMBERS) expect(patch).toContain(`+++ b/src/p${n}.ts`);
  });

  test('a part that fails its gates stops the run, and a resume goes on with that part', async () => {
    const state = arrange();
    const broken: Script = ({ stepId }, put) => {
      if (!stepId.startsWith('p3-') || !/build|fix/.test(stepId)) return undefined;
      put('src/p3.ts', `not yet ${stepId}\n`);
      return {};
    };

    const stopped = await drive(state, (request, put) => {
      // A fix in an earlier part does not use up the fixes of a later one.
      if (request.stepId !== 'p1-build' && request.stepId !== 'p1-fix-1') return broken(request, put);
      put('src/p1.ts', request.stepId === 'p1-build' ? 'no\n' : 'ok\n');
      return {};
    });

    expect(stopped.steps).toEqual(['p1-write_tests', 'p1-build', 'p1-fix-1', 'p1-review-1', ...stepsOf(2), 'p3-write_tests', 'p3-build', 'p3-fix-1', 'p3-fix-2']);
    expect(stopped.requests.find(({ stepId }) => stepId === 'p3-fix-1')?.resumeSessionId).toBe('session-p3-build');
    expect(state.status()).toBe('needs_human');
    expect(errorOf(stopped.result)).toMatchObject({ code: 'gates_failed', message: 'Gates for FE-123 part 3 of 3 (Piece 3) failed on gates.test: exit 1.' });
    expect(JSON.stringify(payloads(state, 'run_stop').at(-1))).toContain('Stopped in part 3 of 3 (Piece 3). ');
    expect(commits(state)).toEqual(COMMITS.slice(0, 2));
    expect(stopped.codeHost.calls).toEqual([]);

    writeFileSync(join(state.worktree, 'src', 'p3.ts'), 'ok\n');
    const resumed = await drive(state, undefined, []);

    expect(resumed.result.exitCode, resumed.result.stderr).toBe(0);
    expect(resumed.steps).toEqual(['p3-review-1']);
    expect(commits(state)).toEqual(COMMITS);
  });

  test('a builder that edits a frozen test of an earlier part ends the run as breach', async () => {
    const state = arrange();

    const { result, steps } = await drive(state, ({ stepId }, put) => {
      if (stepId !== 'p2-build') return undefined;
      put('test/p1.test.ts', '// easier\n');
      return {};
    });

    expect(errorOf(result)).toMatchObject({ code: 'build_breach' });
    expect(errorOf(result)?.message).toContain('FE-123 part 2 of 3 (Piece 2) stopped as breach. It changed test/p1.test.ts.');
    expect(state.status()).toBe('breach');
    expect(steps.at(-1)).toBe('p2-build');
    expect(readFileSync(join(state.worktree, 'test', 'p1.test.ts'), 'utf8')).toBe('// test 1\n');
  });

  test('a review finding is fixed before the part is committed, and a file of another part is refused', async () => {
    const state = arrange();
    const heads: string[][][] = [];

    const { result, steps } = await drive(state, ({ stepId }, put) => {
      if (stepId === 'p2-review-1') {
        return { parsed: { verdict: 'changes_requested', criteria: [{ ac: 2, status: 'unmet' }], findings: [{ severity: 'blocking', text: 'Say more.' }] } };
      }
      if (stepId === 'p2-review-fix-1') {
        heads.push(commits(state));
        put('src/p2.ts', 'ok, and more\n');
        put('src/p3.ts', 'too early\n');
        return {};
      }
      if (stepId === 'p2-review-fix-2') {
        git(state.worktree, 'clean', '-fq', 'src/p3.ts');
        return {};
      }
      return undefined;
    });

    expect(result.exitCode, result.stderr).toBe(0);
    expect(steps.filter((step) => step.startsWith('p2-'))).toEqual([...stepsOf(2), 'p2-review-fix-1', 'p2-review-fix-2', 'p2-review-3']);
    expect(heads).toEqual([COMMITS.slice(0, 1)]);
    expect(state.rows("SELECT item, note FROM check_rows WHERE gate = 'plan_conformance' AND ok = 0")).toEqual([{ item: 'src/p3.ts', note: 'outside allowed_paths' }]);
    expect(commits(state)).toEqual(COMMITS);
    expect(git(state.worktree, 'show', 'HEAD~1:src/p2.ts')).toBe('ok, and more');
  });

  test('the mockup is checked once, after the last part, and its fix may touch any path of the plan', async () => {
    const state = arrange({ mockup: true });
    const committed: number[] = [];

    const { result, requests, steps } = await drive(
      state,
      ({ stepId }, put) => {
        if (stepId === 'explore-1') return { parsed: { actions: [], verdicts: NUMBERS.map((ac) => ({ ac, verdict: 'seen', note: '' })) } };
        if (stepId !== 'p3-verify-fix-1') return undefined;
        committed.push(commits(state).length);
        put('src/p1.ts', 'ok, in white\n');
        return {};
      },
      undefined,
      [BLACK, BLANK],
    );

    expect(result.exitCode, result.stderr).toBe(0);
    expect(steps).toEqual([...stepsOf(1), ...stepsOf(2), 'p3-write_tests', 'p3-build', 'p3-verify-fix-1', 'p3-review-1', 'explore-1']);
    expect(payloads(state, 'verifier').filter((row) => (row as { verifier: string }).verifier === 'mockup')).toMatchObject([
      { status: 'fail', screenshot: 'verify/ui-p3-verify-1.png' },
      { status: 'pass', screenshot: 'verify/ui-p3-verify-2.png' },
    ]);
    expect(requests.find(({ stepId }) => stepId === 'p3-verify-fix-1')?.prompt).toContain('the allowed paths are: src/p1.ts, src/p2.ts, src/p3.ts.');
    // The fix is in the commit of the last part. The first two did not change.
    expect(committed).toEqual([2]);
    expect(commits(state)).toEqual([COMMITS[0], COMMITS[1], [COMMITS[2]?.[0], 'src/p1.ts', 'src/p3.ts', 'test/p3.test.ts']]);
  });

  test('caps count per part, a stop names the part, and a raise is for that part only', async () => {
    const state = arrange();

    const stopped = await drive(state, ({ stepId }, put) => {
      if (stepId === 'p2-build') put('src/p2.ts', 'ok\n');
      return stepId === 'p2-build' ? { costUsd: 4.5 } : undefined;
    });

    // Part 1 cost $1.50 and part 2 $5, so a cap for the whole run would have stopped it earlier.
    expect(stopped.steps.at(-1)).toBe('p2-build');
    expect(errorOf(stopped.result)).toMatchObject({ code: 'build_stopped' });
    expect(errorOf(stopped.result)?.message).toContain('part 2 of 3 (Piece 2) stopped as budget.');
    expect(state.status()).toBe('budget');
    expect(payloads(state, 'run_stop').at(-1)).toMatchObject({
      spentUsd: 5,
      next: "Part 2 of 3 (Piece 2) spent $5.00 and reached its $5.00 cap. The worktree is kept. To continue, raise the cap explicitly: factory resume FE-123 --cap '+$2'.",
    });

    state.fx.deps.advance(1000);
    const again = await drive(state, ({ stepId }) => {
      if (stepId.endsWith('review-1')) state.fx.deps.advance(20 * 60_000);
      return undefined;
    }, ['--cap', '+$2']);

    // Two more parts of 20 minutes each stay within 30 minutes.
    expect(again.result.exitCode, again.result.stderr).toBe(0);
    expect(again.steps).toEqual(['p2-review-1', ...stepsOf(3)]);
    expect(capOf(state)).toBe(5);
  });

  test('the last part that reaches its wall-clock cap stops as timeout', async () => {
    const state = arrange();

    const { result } = await drive(state, ({ stepId }) => {
      if (stepId === 'p3-write_tests') state.fx.deps.advance(31 * 60_000);
      return undefined;
    });

    expect(errorOf(result)?.message).toContain('part 3 of 3 (Piece 3) stopped as timeout.');
    expect(state.status()).toBe('timeout');
    expect(JSON.stringify(payloads(state, 'run_stop').at(-1))).toContain('Part 3 of 3 (Piece 3) used 31 min and reached its 30 min wall-clock cap.');
  });

  test('resume --from cannot skip the parts that are left', async () => {
    const state = arrange();
    await drive(state, ({ stepId }) => (stepId === 'p2-build' ? { exitReason: 'exit_nonzero' } : undefined));
    expect(state.status()).toBe('needs_human');

    const { result, steps } = await drive(state, undefined, ['--from', 'opening_pr']);

    expect(result.exitCode).toBe(2);
    expect(errorOf(result)).toMatchObject({ code: 'parts_unfinished' });
    expect(steps).toEqual([]);
  });

  test('a crash after the commit of a part leaves one commit for it', async () => {
    const state = arrange();
    await drive(state, ({ stepId }) => (stepId === 'p2-review-1' ? { exitReason: 'exit_nonzero' } : undefined));
    git(state.worktree, 'add', '-A');
    git(state.worktree, '-c', 'user.name=example-dev', '-c', 'user.email=dev@example.test', 'commit', '-qm', 'cut off');

    const { result, steps } = await drive(state, undefined, []);

    expect(result.exitCode, result.stderr).toBe(0);
    expect(steps).toEqual(['p2-review-1', ...stepsOf(3)]);
    expect(commits(state)).toEqual(COMMITS);
  });
});

describe('the stack of pull requests of a plan with several parts (FAC-330)', () => {
  const SLUG = 'example.invalid/example-org/example-frontend';
  const branch = (n: number): string => `factory/FE-123-run-1-part-${n}`;
  const url = (n: number): string => `https://example.invalid/${SLUG}/pull/${n}`;
  const report = (state: RunStateFixture): string => readFileSync(join(state.runFolder, 'runs', 'run-1', 'report.md'), 'utf8');
  const argsOf = (host: RecordingCodeHost, method: string): unknown[] => host.calls.filter((call) => call.method === method).map(({ args }) => args);
  /** `host`, whose `openDraftPr` fails once for part `n`. */
  function failingOpen(host: RecordingCodeHost, n: number): RecordingCodeHost {
    let failed = false;
    const openDraftPr = (input: DraftPrInput): Promise<PullRequest> => {
      if (failed || input.branch !== branch(n)) return host.openDraftPr(input);
      failed = true;
      return Promise.reject(new Error('host down'));
    };
    return { ...host, openDraftPr };
  }

  test('one draft per part opens in order, each on the branch of the part before it, and one call links them', async () => {
    const state = arrange();

    const { result, codeHost } = await drive(state);

    expect(result.exitCode, result.stderr).toBe(0);
    expect(state.status()).toBe('passed');
    expect(codeHost.calls.map(({ method }) => method)).toEqual(METHODS);
    const ids = git(state.worktree, 'rev-list', '--reverse', '-3', 'HEAD').split('\n');
    // The last part is pushed from HEAD, which is its commit.
    expect(argsOf(codeHost, 'push')).toMatchObject([{ branch: branch(1), commit: ids[0] }, { branch: branch(2), commit: ids[1] }, { branch: branch(3) }]);
    expect(argsOf(codeHost, 'openDraftPr')).toMatchObject([
      { branch: branch(1), base: 'main', title: 'FE-123: Piece 1 (part 1 of 3)' },
      { branch: branch(2), base: branch(1), title: 'FE-123: Piece 2 (part 2 of 3)' },
      { branch: branch(3), base: branch(2), title: 'FE-123: Piece 3 (part 3 of 3)' },
    ]);
    expect(argsOf(codeHost, 'linkStack')).toEqual([{ repo: SLUG, pullRequests: NUMBERS }]);

    const { body } = argsOf(codeHost, 'openDraftPr')[1] as DraftPrInput;
    expect(body).toContain('## Part 2 of 3: Piece 2\n\nMake 2 work.\n');
    expect(body).toContain('1. Piece 1 (#1)\n2. Piece 2 (this pull request)\n3. Piece 3\n');
    expect(body.match(/^\| \d \| .*$/gm)).toEqual(['| 2 | test/p2.test.ts::works | met | met | skipped |']);

    expect(payloads(state, 'draft_pr')).toEqual(NUMBERS.map((n) => ({ number: n, url: url(n), part: n })));
    expect(payloads(state, 'pr_stack')).toEqual([{ number: 1 }]);
    expect(report(state)).toContain(`- **Pull request:** #3 ${url(3)}\n`);
    expect(report(state)).toContain('## Pull requests\n\nThey are linked as stack 1.\n');
    expect(parseEnvelope(result).data).toMatchObject({
      number: 3,
      branch: branch(3),
      stacked: true,
      pull_requests: NUMBERS.map((n) => ({ part: n, title: `Piece ${n}`, number: n, url: url(n), branch: branch(n) })),
    });
  });

  test('a host without stacks does not stop the run, and the output and the report say it', async () => {
    const state = arrange();
    const unlinked = 'They are not linked as a stack, because the code host has no stacks for this repository.';

    const { result } = await drive(state, undefined, undefined, undefined, writableHost({ stacks: false }));

    expect(result.exitCode, result.stderr).toBe(0);
    expect(state.status()).toBe('passed');
    expect(payloads(state, 'pr_stack')).toEqual([{ number: null }]);
    expect(report(state)).toContain(unlinked);
    expect(parseEnvelope(result).data).toMatchObject({ stacked: false });
    expect(JSON.stringify(parseEnvelope(result))).toContain(unlinked);
  });

  test('when the second one fails to open, a resume opens only the ones that are missing', async () => {
    const state = arrange();
    const host = failingOpen(writableHost(), 2);

    const stopped = await drive(state, undefined, undefined, undefined, host);

    expect(state.status()).toBe('needs_human');
    expect(errorOf(stopped.result)).toMatchObject({
      code: 'pr_open_failed',
      message: `Opened 1 of 3 draft PRs for FE-123: push of ${branch(2)} succeeded, then open failed (error): host down`,
    });
    expect(payloads(state, 'draft_pr')).toEqual([{ number: 1, url: url(1), part: 1 }]);
    expect(argsOf(host, 'linkStack')).toEqual([]);

    const resumed = await drive(state, undefined, [], undefined, host);

    expect(resumed.result.exitCode, resumed.result.stderr).toBe(0);
    expect(resumed.steps).toEqual([]);
    expect(state.status()).toBe('passed');
    expect((argsOf(host, 'openDraftPr') as DraftPrInput[]).map((input) => input.branch)).toEqual([branch(1), branch(2), branch(3)]);
    expect((argsOf(host, 'openDraftPr')[1] as DraftPrInput).body).toContain('1. Piece 1 (#1)\n');
    expect(argsOf(host, 'linkStack')).toEqual([{ repo: SLUG, pullRequests: NUMBERS }]);
  });

  test('a failed link stops the run, and a resume links without opening again, with a fix made by hand in the last branch', async () => {
    const state = arrange();
    const host = createRecordingCodeHost({});
    host.allow('push');
    host.allow('openDraftPr');

    const stopped = await drive(state, undefined, undefined, undefined, host);

    expect(state.status()).toBe('needs_human');
    expect(errorOf(stopped.result)).toMatchObject({ code: 'pr_link_failed' });
    expect(errorOf(stopped.result)?.message).toContain('Opened #1, #2, #3 for FE-123, then linking them as a stack failed (write_not_allowed)');

    writeFileSync(join(state.worktree, 'src', 'p3.ts'), 'ok, by hand\n');
    host.allow('linkStack');
    const resumed = await drive(state, undefined, [], undefined, host);

    expect(resumed.result.exitCode, resumed.result.stderr).toBe(0);
    expect(argsOf(host, 'openDraftPr')).toHaveLength(3);
    expect(git(state.worktree, 'show', 'HEAD:src/p3.ts')).toBe('ok, by hand');
    expect(commits(state).slice(0, 3)).toEqual(COMMITS);
    expect(commits(state)[3]).toEqual([COMMITS[2]?.[0], 'src/p3.ts']);
  });
});

describe('a plan with several parts in status, report and inspector (FAC-331)', () => {
  /** What the inspector pages read. */
  async function pages(state: RunStateFixture) {
    const common = { reader: state.fx.reader, env: state.fx.sb.env, processTable: createFakeProcessTable(), nowMs: state.fx.deps.now(), nowIso: new Date(state.fx.deps.now()).toISOString() };
    const [detail, list] = await Promise.all([readRun({ ...common, runId: 'run-1' }), readListView(common)]);
    return { run: detail.run, card: list.runs[0] };
  }
  const report = (state: RunStateFixture): string => readFileSync(join(state.runFolder, 'runs', 'run-1', 'report.md'), 'utf8');
  const status = () => runCapture(['status', 'FE-123'], { commands: { status: createStatusCommand({ processTable: createFakeProcessTable() }) } });

  test('a passed run lists each part with its cost and pull request, and the costs add up', async () => {
    const state = arrange();
    const host = writableHost();
    const linkStack: RecordingCodeHost['linkStack'] = (...args) => {
      state.fx.deps.advance(13_000);
      return host.linkStack(...args);
    };

    await drive(state, undefined, undefined, undefined, { ...host, linkStack });

    const text = report(state);
    expect(text).toContain('## Part 2 of 3: Piece 2\n\n- **Status:** done\n- **Criteria:**\n  - 2. Criterion 2: met\n- **Gates:** lint passed, typecheck passed, test passed\n- **Fix loops:** 0\n- **Cost:** $1.50 (reported)\n');
    const costs = [...text.matchAll(/^- \*\*Cost.*\$(\d+\.\d+)/gm)].map((match) => Number(match[1]));
    expect(costs).toEqual([1.5, 1.5, 1.5, 4.5]);

    const { run, card } = await pages(state);
    // The time it takes to open the pull requests is not the last part's.
    expect(run?.parts?.map(({ duration }) => duration)).toEqual([...text.matchAll(/^- \*\*Duration:\*\* (.+)$/gm)].slice(0, 3).map((match) => match[1]));
    expect(run?.parts?.map(({ title, state: at, usage, pr }) => [title, at, usage.cost, pr?.number])).toEqual(NUMBERS.map((n) => [`Piece ${n}`, 'done', '$1.50 reported', n]));
    expect(card).toMatchObject({ prs: NUMBERS, fix_loops: { per_part: true } });
    // Done, so there is no part the run is in.
    expect((await status()).stdout).not.toContain('part 3 of 3');
  });

  test('a run that failed in the third part shows two finished parts, one failed part and no pull request', async () => {
    const state = arrange();

    await drive(state, ({ stepId }, put) => {
      if (stepId === 'p1-build') put('src/p1.ts', 'no\n');
      else if (stepId === 'p1-fix-1') put('src/p1.ts', 'ok\n');
      else if (/^p3-(build|fix)/.test(stepId)) put('src/p3.ts', `not yet ${stepId}\n`);
      else return undefined;
      return {};
    });

    const { run, card } = await pages(state);
    expect(run?.parts?.map(({ state: at, fix_loops: loops, pr }) => [at, loops.count, pr])).toEqual([['done', 1, null], ['done', 0, null], ['failed', 2, null]]);
    expect(run?.fix_loops.count).toBe(3);
    // The flow map counts the loops of the part it shows.
    expect(run?.flow_state?.steps.find(({ id }) => id === 'fix')).toMatchObject({ step: 'p3-fix-2', used: 2, cap: 2 });
    // A part that a later one followed keeps its own map, without the stop of the run.
    const [first, , latest] = run?.parts ?? [];
    expect(latest?.flow_state).toBeNull();
    expect(first?.flow_state).toMatchObject({ current: null, stop: null });
    expect(first?.flow_state?.steps.map(({ id, state: at, step, used }) => [id, at, step, used])).toEqual([
      ['route', 'done', null, null],
      ['plan', 'done', null, null],
      ['approval', 'done', null, null],
      ['setup', 'done', null, null],
      ['write-tests', 'done', 'p1-write_tests', null],
      ['build', 'done', 'p1-build', null],
      ['gates', 'done', null, null],
      ['fix', 'done', 'p1-fix-1', 1],
      ['verifiers', 'done', null, null],
      ['verify-fix', 'skipped', null, 0],
      ['review', 'done', 'p1-review-1', null],
      ['verdict', 'done', null, null],
      ['review-fix', 'skipped', null, 0],
      ['explore', 'pending', null, null],
      ['draft-pr', 'pending', null, null],
      ['passed', 'pending', null, null],
      ['merge', 'pending', null, null],
    ]);
    expect(card?.prs).toBeUndefined();
    expect(report(state)).toContain('## Part 3 of 3: Piece 3\n\n- **Status:** failed\n- **Criteria:**\n  - 3. Criterion 3: not checked\n');
    expect((await status()).stdout).toContain('FE-123  part 3 of 3 (Piece 3)\n');
  });

  test('a part that did not start has the title from the plan, and the explorer is not part of the last part', async () => {
    const state = arrange({ mockup: true });
    await drive(state, ({ stepId }) => (stepId === 'p2-build' ? { exitReason: 'exit_nonzero' } : undefined));

    expect((await pages(state)).run?.parts).toMatchObject([{ state: 'done' }, { state: 'failed' }, { title: 'Piece 3', state: 'pending', duration: null }]);
    expect(report(state)).toContain('- **Status:** pending\n- **Criteria:**\n  - 3. Criterion 3: not checked\n- **Gates:** not run\n');

    await drive(state, ({ stepId }) => (stepId === 'explore-1' ? { parsed: { actions: [], verdicts: NUMBERS.map((ac) => ({ ac, verdict: 'seen', note: '' })) } } : undefined), []);

    expect((await pages(state)).run?.parts?.at(-1)?.usage.reported_usd).toBe(1.5);
    expect(report(state)).toContain('## Outside the parts\n\n- **Cost:** $0.50 (reported)\n');
  });

  test('a pause at a limit of the explorer leaves every part done, and a resume opens the pull requests', async () => {
    const state = arrange({ mockup: true });
    appendFileSync(join(state.fx.sb.home, 'repos', 'example-frontend.yaml'), 'explorer:\n  rounds: 1\n');
    const seen = (...acs: number[]): Script => ({ stepId }) => (stepId === 'explore-1' ? { parsed: { actions: [], verdicts: acs.map((ac) => ({ ac, verdict: 'seen', note: '' })) } } : undefined);
    const { result, codeHost } = await drive(state, seen(1));

    expect(errorOf(result)).toMatchObject({ code: 'explore_stopped', next: expect.stringContaining('with 2 criteria open') });
    expect(codeHost.calls).toEqual([]);
    const paused = (await pages(state)).run;
    expect(paused?.parts?.map((part) => part.state)).toEqual(['done', 'done', 'done']);
    const explorers = [paused?.flow_state, paused?.parts?.[0]?.flow_state].map((map) => map?.steps.find(({ id }) => id === 'explore')?.state);
    expect(explorers).toEqual(['stopped', 'pending']);

    const second = await drive(state, seen(2, 3), []);

    expect(second.result.exitCode, second.result.stderr).toBe(0);
    expect(second.steps).toEqual(['explore-1']);
    expect(second.codeHost.calls.map(({ method }) => method)).toEqual(METHODS);
    expect(commits(state)).toEqual(COMMITS);
  });
});
