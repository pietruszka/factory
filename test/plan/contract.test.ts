import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';

import { plannerPrompt, plannerRetryPrompt, plannerRevisePrompt, splitCriteria, validatePlan } from '../../src/plan/contract.js';

const PATH_LINES = 'allowed_paths:\n  - src/todos.ts\n';
const DENY_LINE = 'deny_paths: []\n';
const CHECKS = [
  'ac_checks:',
  '  - ac: 1',
  '    test: "test/example.test.ts::example criterion"',
  '  - ac: 2',
  '    test: "test/example.test.ts::another criterion"',
  '',
].join('\n');
const QUESTIONS_LINE = 'open_questions: []\n';

const plan = (...front: string[]): string => `---\n${front.join('')}---\n\n# Plan\n\nExample plan.\n`;
const CANONICAL = plan(PATH_LINES, DENY_LINE, CHECKS, QUESTIONS_LINE);

const ONE = [{ ac: 1, text: 'Example criteria' }];
const TWO = [
  { ac: 1, text: 'Example criterion.' },
  { ac: 2, text: 'Another criterion.' },
];
const check = (markdown: string, criteria = ONE, protectedGlobs: string[] = []) =>
  validatePlan({ markdown, criteria, protectedGlobs, flow: 'A' });

const PROMPT = [
  'Read the context pack at context/pack.json. It is the only source for the ticket, the gates, the tier and the protected globs.',
  'Write plan.md in the worktree root. Change no other file.',
  'Start the file with YAML front matter between a line --- and a line ---. The front matter has these keys and no others:',
  'allowed_paths: a non-empty list of paths this plan may change.',
  'deny_paths: a list of paths this plan must not change. An empty list is allowed.',
  'ac_checks: one entry for every acceptance criterion in the pack. An entry is { ac: <number>, test: "<file>::<name>" } or { ac: <number>, manual: "<note>" }, and not both.',
  'open_questions: a list of { question: "<text>", blocking: true } or { question: "<text>", blocking: false }. Omit blocking to mean false. A blocking question means the plan cannot be approved.',
  'parts: an optional list of { title: "<text>", goal: "<text>", allowed_paths: [<paths>], criteria: [<numbers>] }. The parts are built one after another, in list order. Omit the key when the plan is one part.',
  'Make one part for each feature that a user could use on its own: a ticket to search, archive and share notes is three parts, also when each is small. A ticket with one feature is one part, also when it changes many files, unless it needs more than about 600 changed lines.',
  'Split by function, not by layer or file type. Put shared foundations first. Each part must pass lint, typecheck and tests with only the parts before it.',
  'Every criterion number belongs to exactly one part, and every part has at least one. The allowed_paths of a part stay inside the allowed_paths of the plan. Parts may share paths, but a test file in ac_checks belongs to one part only.',
  'Never refuse or stop because the ticket is large.',
  'An allowed_paths entry must not match a protected glob. Matching is the entry text against the glob. A wider entry such as src/** is not rejected for a protected path, and it does not excuse one.',
  'Every criterion number in the pack needs an ac_checks entry with that ac. Ask a blocking question instead of guessing.',
  '',
  '---',
  'allowed_paths:',
  '  - src/todos.ts',
  'deny_paths: []',
  'ac_checks:',
  '  - ac: 1',
  '    test: "test/todos.test.ts::adds a todo"',
  'open_questions: []',
  '---',
  '',
  '# Goal',
  '',
  'State the goal, the steps and the assumptions in the body.',
].join('\n');

describe('splitCriteria', () => {
  test.each([
    ['Example criteria', [{ ac: 1, text: 'Example criteria' }]],
    ['* Example criterion.\n* Another criterion.', TWO],
    ['- one\n- two', [{ ac: 1, text: 'one' }, { ac: 2, text: 'two' }]],
    ['1. one\n2) two', [{ ac: 1, text: 'one' }, { ac: 2, text: 'two' }]],
    ['* one\ncontinued', [{ ac: 1, text: 'one\ncontinued' }]],
    ['Note:\n* one', [{ ac: 1, text: 'one' }]],
    ['* one\n\n* two', [{ ac: 1, text: 'one' }, { ac: 2, text: 'two' }]],
    ['', []],
    ['   ', []],
  ])('splits %j into numbered criteria', (input, expected) => {
    expect(splitCriteria(input)).toEqual(expected);
  });
});

describe('validatePlan accepts a contract', () => {
  test('the four keys are accepted and an extra ac entry is ignored', () => {
    const one = check(CANONICAL);
    expect(one).toMatchObject({ ok: true, approvable: true, questions: [], plan: { allowed_paths: ['src/todos.ts'] } });
    expect(check(CANONICAL, TWO)).toMatchObject({ ok: true, approvable: true });
  });

  test('a key outside the four is refused, including ticket', () => {
    expect(check(plan('ticket: FE-123\n', PATH_LINES, DENY_LINE, CHECKS, QUESTIONS_LINE))).toEqual({
      ok: false,
      error: 'plan.md front matter has an unknown key ticket.',
      approvable: false,
      questions: [],
    });
  });

  test('the planner prompt names the pack and the front matter keys', () => {
    expect(plannerPrompt('context/pack.json', 'A')).toBe(PROMPT);
  });
});

describe('validatePlan rejects a plan that is not a contract', () => {
  test.each([
    ['# Plan\n', 'plan.md is missing front matter.'],
    ['---', 'plan.md is missing front matter.'],
    ['---\nallowed_paths:\n  - src/todos.ts\n', 'plan.md front matter is not closed.'],
    ['---\nallowed_paths: [\n---\n', 'plan.md front matter is not valid YAML.'],
    [plan(DENY_LINE, CHECKS, QUESTIONS_LINE), 'plan.md front matter is missing allowed_paths.'],
    [plan(PATH_LINES, CHECKS, QUESTIONS_LINE), 'plan.md front matter is missing deny_paths.'],
    [
      plan('allowed_paths: []\n', DENY_LINE, CHECKS, QUESTIONS_LINE),
      'plan.md front matter key allowed_paths must be a non-empty list of strings.',
    ],
    [
      plan(PATH_LINES, DENY_LINE, 'ac_checks:\n  - ac: 1\n    test: "adds a todo"\n', QUESTIONS_LINE),
      'plan.md ac_checks entry for criterion 1 test must be "<file>::<name>".',
    ],
  ])('rejects %j', (markdown, error) => {
    expect(check(markdown)).toEqual({ ok: false, error, approvable: false, questions: [] });
  });

  test('the retry prompt is the prompt, a blank line and the two retry lines', () => {
    expect(plannerRetryPrompt('context/pack.json', 'A', 'plan.md front matter is missing allowed_paths.')).toBe(
      `${PROMPT}\n\nThe previous plan.md was rejected: plan.md front matter is missing allowed_paths.\nWrite plan.md again and fix that. Change no other file.`,
    );
  });
});

describe('validatePlan refuses a test file the freezer cannot use', () => {
  const works = [{ ac: 1, text: 'Works.' }];
  const fileError = (file: string) =>
    `plan.md ac_checks entry for criterion 1 test file "${file}" must be a relative path with no ".." segment and no "*" or "?".`;
  const checks = (testRef: string) => `ac_checks:\n  - ac: 1\n    test: "${testRef}"\n`;

  test.each([
    ['../x.test.ts::works', '../x.test.ts'],
    ['/abs/x.test.ts::works', '/abs/x.test.ts'],
    ['test/*.test.ts::works', 'test/*.test.ts'],
    ['test/?.test.ts::works', 'test/?.test.ts'],
    ['test/::works', 'test/'],
  ])('refuses %s', (testRef, file) => {
    expect(check(plan(PATH_LINES, DENY_LINE, checks(testRef), QUESTIONS_LINE), works)).toEqual({
      ok: false,
      error: fileError(file),
      approvable: false,
      questions: [],
    });
  });

  test('a relative test file and a manual note are accepted', () => {
    expect(
      check(plan(PATH_LINES, DENY_LINE, checks('test/a.test.ts::first criterion'), QUESTIONS_LINE), works),
    ).toMatchObject({
      ok: true,
      plan: { ac_checks: [{ ac: 1, test: 'test/a.test.ts::first criterion' }] },
    });
    expect(check(plan(PATH_LINES, DENY_LINE, 'ac_checks:\n  - ac: 1\n    manual: "check by hand"\n', QUESTIONS_LINE), works)).toMatchObject({
      ok: true,
      plan: { ac_checks: [{ ac: 1, manual: 'check by hand' }] },
    });
  });
});

describe('validatePlan checks paths and criteria', () => {
  const paths = (...entries: string[]) => `allowed_paths:\n${entries.map((entry) => `  - ${entry}\n`).join('')}`;
  const ac1 = 'ac_checks:\n  - ac: 1\n    manual: "Open the page."\n';

  test('an allowed path that matches a protected glob is refused by name', () => {
    expect(check(plan(paths('src/todos.ts', 'src/secret.ts'), DENY_LINE, CHECKS, QUESTIONS_LINE), ONE, ['src/secret.ts'])).toMatchObject({
      ok: false,
      error: 'plan.md allowed_paths includes src/secret.ts, which matches a protected glob.',
    });
    expect(check(plan(paths('src/secret/key.ts'), DENY_LINE, CHECKS, QUESTIONS_LINE), ONE, ['src/secret/**'])).toMatchObject({
      ok: false,
      error: 'plan.md allowed_paths includes src/secret/key.ts, which matches a protected glob.',
    });
  });

  test('a wider entry or an unrelated glob is accepted', () => {
    expect(check(plan(paths('src/**'), DENY_LINE, CHECKS, QUESTIONS_LINE), ONE, ['src/secret/**'])).toMatchObject({ ok: true });
    expect(check(plan(paths('src/secret.ts'), DENY_LINE, CHECKS, QUESTIONS_LINE), ONE, ['**/*.lock'])).toMatchObject({ ok: true });
  });

  test('with risk tiers, an allowed path that reaches T2 is refused by name (FAC-268)', () => {
    const tiers = { T0: ['docs/**'], T1: ['src/**'], T2: ['package.json', 'src/auth/**'] };
    const errorOf = (entry: string, denied = DENY_LINE) => {
      const verdict = validatePlan({ markdown: plan(paths(entry), denied, CHECKS, QUESTIONS_LINE), criteria: ONE, protectedGlobs: [], flow: 'A', riskTiers: tiers });
      return verdict.ok ? undefined : verdict.error;
    };
    expect(errorOf('src/todos.ts')).toBeUndefined();
    expect(errorOf('docs/**')).toBeUndefined();
    expect(errorOf('package.json')).toContain('includes package.json, which is tier T2.');
    expect(errorOf('vite.config.ts')).toContain('includes vite.config.ts, which is tier T2.');
    expect(errorOf('src/**')).toContain('includes src/**, which can reach src/auth/** (tier T2).');
    expect(errorOf('src/**', 'deny_paths:\n  - src/auth/**\n')).toBeUndefined();
  });

  const deny = (...entries: string[]) => `deny_paths:\n${entries.map((entry) => `  - ${entry}\n`).join('')}`;
  const never = (list: string, entry: string, fault: string) =>
    `plan.md ${list} entry "${entry}" has a "${fault}" segment; write it relative to the worktree.`;

  test('an allowed path that can never match is refused by name', () => {
    expect(check(plan(paths('./src/**'), DENY_LINE, ac1, QUESTIONS_LINE))).toEqual({
      ok: false,
      error: never('allowed_paths', './src/**', '.'),
      approvable: false,
      questions: [],
    });
  });

  test('a deny path that can never match is refused by name', () => {
    expect(check(plan(paths('src/**'), deny('./secrets/**'), ac1, QUESTIONS_LINE))).toEqual({
      ok: false,
      error: never('deny_paths', './secrets/**', '.'),
      approvable: false,
      questions: [],
    });
  });

  test('a dotted allowed path is refused before the protected-glob check', () => {
    expect(check(plan(paths('./.github/workflows/ci.yml'), DENY_LINE, ac1, QUESTIONS_LINE), ONE, ['.github/**'])).toEqual({
      ok: false,
      error: never('allowed_paths', './.github/workflows/ci.yml', '.'),
      approvable: false,
      questions: [],
    });
  });

  test('a matching allowed path and deny path are accepted', () => {
    expect(check(plan(paths('src/**'), deny('src/secret/**'), ac1, QUESTIONS_LINE))).toMatchObject({ ok: true });
  });

  test('a criterion without an ac_checks entry is refused by number and text', () => {
    expect(check(plan(PATH_LINES, DENY_LINE, ac1, QUESTIONS_LINE), TWO)).toMatchObject({
      ok: false,
      error: 'plan.md ac_checks has no entry for criterion 2 (Another criterion.).',
    });
  });

  test('a check for a criterion that does not exist is ignored', () => {
    const only9 = 'ac_checks:\n  - ac: 9\n    manual: "Open the page."\n';
    expect(check(plan(PATH_LINES, DENY_LINE, only9, QUESTIONS_LINE), [])).toMatchObject({ ok: true, approvable: true });
  });
});

describe('validatePlan keeps one check per criterion', () => {
  test('the returned plan drops a check for a missing criterion and a second check for the same one', () => {
    const twice =
      'ac_checks:\n  - ac: 1\n    manual: "First."\n  - ac: 1\n    manual: "Second."\n  - ac: 9\n    manual: "Extra."\n';
    expect(check(plan(PATH_LINES, DENY_LINE, twice, QUESTIONS_LINE), ONE)).toMatchObject({
      ok: true,
      plan: { ac_checks: [{ ac: 1, manual: 'First.' }] },
    });
  });
});

describe('validatePlan reads blocking questions', () => {
  const questions = (...lines: string[]) => `open_questions:\n${lines.join('')}`;

  test('a blocking question is not approvable and the other question is kept as non-blocking', () => {
    const body = plan(
      PATH_LINES,
      DENY_LINE,
      CHECKS,
      questions(
        '  - question: "Which file owns the heading?"\n    blocking: true\n',
        '  - question: "Is the heading level 2?"\n    blocking: false\n',
      ),
    );
    expect(check(body)).toMatchObject({
      ok: true,
      approvable: false,
      questions: ['Which file owns the heading?'],
      plan: { open_questions: [{ question: 'Which file owns the heading?', blocking: true }, { question: 'Is the heading level 2?', blocking: false }] },
    });
  });

  test('a blocking value that is not a boolean is refused', () => {
    const body = plan(PATH_LINES, DENY_LINE, CHECKS, questions('  - question: "Q"\n    blocking: "yes"\n'));

    expect(check(body)).toMatchObject({ ok: false, error: 'plan.md open_questions entry 1 key blocking must be a boolean.' });
  });

  test('a question without blocking is not blocking', () => {
    const body = plan(PATH_LINES, DENY_LINE, CHECKS, questions('  - question: "Is the heading level 2?"\n'));
    expect(check(body)).toMatchObject({ ok: true, approvable: true, questions: [] });
  });
});

describe('the repro block of a flow E plan', () => {
  const PATHS = 'allowed_paths:\n  - src/todos.ts\n  - test/\n';
  const repro = (testRef = 'test/todos.test.ts::ticks only the chosen todo') =>
    `repro:\n  test: "${testRef}"\n  approach: "Add two todos, then tick the second."\n  expected_failure: "The first todo is done."\n`;
  const bug = (block: string, options: { paths?: string; deny?: string; protectedGlobs?: string[]; base?: string } = {}) =>
    validatePlan({
      markdown: plan(options.paths ?? PATHS, options.deny ?? DENY_LINE, CHECKS, block, QUESTIONS_LINE),
      criteria: ONE,
      protectedGlobs: options.protectedGlobs ?? [],
      flow: 'E',
      baseText: (path) => (path === 'test/todos.test.ts' ? options.base : undefined),
    });

  test('a valid block is kept as its three fields', () => {
    expect(bug(repro())).toMatchObject({
      ok: true,
      approvable: true,
      plan: {
        repro: {
          test: 'test/todos.test.ts::ticks only the chosen todo',
          approach: 'Add two todos, then tick the second.',
          expected_failure: 'The first todo is done.',
        },
      },
    });
  });

  test.each([
    ['', 'plan.md front matter key repro is required for flow E.'],
    ['repro: soon\n', 'plan.md repro test must be "<file>::<name>".'],
    [repro('test/todos.test.ts'), 'plan.md repro test must be "<file>::<name>".'],
    ['repro:\n  test: "test/a.test.ts::a"\n  expected_failure: "b"\n', 'plan.md repro must have an approach.'],
    ['repro:\n  test: "test/a.test.ts::a"\n  approach: "b"\n', 'plan.md repro must have an expected_failure.'],
    [`${repro()}  steps: "x"\n`, 'plan.md repro has an unknown key steps.'],
    [repro('test/../a.test.ts::a'), 'plan.md repro test file "test/../a.test.ts" must be a relative path with no ".." segment and no "*" or "?".'],
    [repro('test/./todos.test.ts::a'), 'plan.md repro test file "test/./todos.test.ts" has a "." segment; write it relative to the worktree.'],
    [repro('test//todos.test.ts::a'), 'plan.md repro test file "test//todos.test.ts" has an empty segment; write it relative to the worktree.'],
    [repro('test/todos.test.ts:: '), 'plan.md repro test must be "<file>::<name>".'],
    [repro('e2e/todos.test.ts::a'), 'plan.md repro test file e2e/todos.test.ts is not in allowed_paths.'],
  ])('rejects %j', (block, error) => {
    expect(bug(block)).toEqual({ ok: false, error, approvable: false, questions: [] });
  });

  test('a denied or protected test file is refused', () => {
    expect(bug(repro(), { deny: 'deny_paths:\n  - test/todos.test.ts\n' })).toMatchObject({
      error: 'plan.md repro test file test/todos.test.ts is in deny_paths.',
    });
    expect(bug(repro(), { protectedGlobs: ['test/**/*.test.ts'] })).toMatchObject({
      error: 'plan.md repro test file test/todos.test.ts matches a protected glob.',
    });
  });

  test('a test name that is already in the file at the base commit is refused', () => {
    const error = 'plan.md repro test test/todos.test.ts::ticks only the chosen todo already exists at the base commit. Name a new test.';
    expect(bug(repro(), { base: "test('ticks only the chosen todo', () => {});" })).toMatchObject({ ok: false, error });
    expect(bug(repro("test/todos.test.ts::doesn't tick"), { base: String.raw`test('doesn\'t tick', () => {});` })).toMatchObject({ ok: false });
  });

  test('a new name in an existing file is accepted, also when a longer name or a comment holds it', () => {
    const base = "// ticks only the chosen todo\ntest('ticks only the chosen todo twice', () => {});";
    expect(bug(repro(), { base })).toMatchObject({ ok: true });
  });

  test('flow A refuses the key as unknown', () => {
    expect(check(plan(PATHS, DENY_LINE, CHECKS, repro(), QUESTIONS_LINE))).toMatchObject({
      ok: false,
      error: 'plan.md front matter has an unknown key repro.',
    });
  });

  test('every flow E prompt asks for the reproduction first, and no flow A prompt does', () => {
    const heading = '# Reproduce the bug first';
    const first = plannerPrompt('context/pack.json', 'E');
    expect(first).toContain(heading);
    expect(first.indexOf(heading)).toBeLessThan(first.indexOf('allowed_paths:'));
    expect(plannerRetryPrompt('context/pack.json', 'E', 'x')).toContain(heading);
    expect(plannerRevisePrompt('context/pack.json', 'E', 'x')).toContain(heading);
    expect(plannerRevisePrompt('context/pack.json', 'A', 'x')).not.toContain(heading);
  });

  test('the example in the flow E prompt is itself a valid flow E plan', () => {
    const prompt = plannerPrompt('context/pack.json', 'E');
    const markdown = prompt.slice(prompt.indexOf('---\nallowed_paths:'));
    expect(validatePlan({ markdown, criteria: ONE, protectedGlobs: [], flow: 'E' })).toMatchObject({ ok: true, approvable: true });
  });
});

test('every flow H prompt says the existing tests are the spec, and no flow A prompt does (FAC-243)', () => {
  const line = 'The tests already in the repo are the spec. Plan no new test.';
  expect(plannerPrompt('context/pack.json', 'H')).toContain(line);
  expect(plannerRetryPrompt('context/pack.json', 'H', 'x')).toContain(line);
  expect(plannerRevisePrompt('context/pack.json', 'H', 'x')).toContain(line);
  expect(plannerPrompt('context/pack.json', 'A')).not.toContain(line);
});

describe('the parts of a plan (FAC-328)', () => {
  const PATHS = 'allowed_paths:\n  - src/**\n';
  const SPLIT = 'ac_checks:\n  - ac: 1\n    test: "test/one.test.ts::one"\n  - ac: 2\n    test: "test/two.test.ts::two"\n';
  const part = (criteria: string, extra = 'allowed_paths: [src/todos.ts]') =>
    `  - title: Part\n    goal: Do it.\n    criteria: ${criteria}\n    ${extra}\n`;
  const parts = (list: string, { flow = 'A', checks = SPLIT } = {}) =>
    validatePlan({ markdown: plan(PATHS, DENY_LINE, checks, `parts:\n${list}`), criteria: TWO, protectedGlobs: [], flow });

  test('a plan without the key has one part that covers everything', () => {
    expect(check(CANONICAL, TWO)).toMatchObject({ ok: true, plan: { parts: [{ allowed_paths: ['src/todos.ts'], criteria: [1, 2] }] } });
  });

  test('valid parts are kept in order and may share a path', () => {
    expect(parts(part('[2]') + part('[1]'))).toMatchObject({
      ok: true,
      plan: {
        parts: [
          { title: 'Part', goal: 'Do it.', allowed_paths: ['src/todos.ts'], criteria: [2] },
          { title: 'Part', goal: 'Do it.', allowed_paths: ['src/todos.ts'], criteria: [1] },
        ],
      },
    });
  });

  test.each([
    ['  []\n', 'plan.md front matter key parts must be a non-empty list.'],
    [part('[1, 2]', 'files: []'), 'plan.md parts entry 1 has an unknown key files.'],
    ['  - goal: Do it.\n', 'plan.md parts entry 1 must have a title.'],
    ['  - title: Part\n', 'plan.md parts entry 1 must have a goal.'],
    [part('[1, 2]', 'allowed_paths: []'), 'plan.md parts entry 1 key allowed_paths must be a non-empty list of strings.'],
    [part('[1, 2]') + part('[]'), 'plan.md parts entry 2 key criteria must be a non-empty list of criterion numbers.'],
    [part('[1]'), 'plan.md parts has no part for criterion 2 (Another criterion.).'],
    [part('[1, 2]') + part('[2]'), 'plan.md parts names criterion 2 2 times. A criterion belongs to exactly one part.'],
    [part('[1, 2, 3]'), 'plan.md parts entry 1 names criterion 3, which the ticket does not have.'],
    [
      part('[1]') + part('[2]', 'allowed_paths: [docs/a.md]'),
      'plan.md parts entry 2 allowed_paths includes docs/a.md, which is outside the allowed_paths of the plan.',
    ],
    [
      part('[1, 2]', 'allowed_paths: [src/../docs/a.md]'),
      'plan.md parts entry 1 allowed_paths entry "src/../docs/a.md" has a ".." segment; write it relative to the worktree.',
    ],
  ])('refuses %j', (list, error) => {
    expect(parts(list)).toEqual({ ok: false, error, approvable: false, questions: [] });
  });

  test('a test file shared by two parts is refused by name, also in another spelling', () => {
    const error = 'plan.md ac_checks test file test/./one.test.ts is in parts 1 and 2. A test file belongs to one part only.';
    const checks = SPLIT.replace('test/two.test.ts', 'test/./one.test.ts');
    expect(parts(part('[1]') + part('[2]'), { checks })).toMatchObject({ ok: false, error });
    expect(parts(part('[1, 2]'), { checks })).toMatchObject({ ok: true });
  });

  test('only flow A may have more than one part, and only its prompt names the key', () => {
    const error = 'plan.md has 2 parts. Only a flow A plan may have more than one part.';
    expect(parts(part('[1]') + part('[2]'), { flow: 'H' })).toMatchObject({ ok: false, error });
    expect(parts(part('[1, 2]'), { flow: 'H' })).toMatchObject({ ok: true });
    for (const flow of ['E', 'H']) expect(plannerPrompt('context/pack.json', flow)).not.toContain('parts:');
  });
});

describe('plan contract docs', () => {
  test('plan contract docs state the keys, the pack, the retry and the protected limit', () => {
    const root = join(import.meta.dirname, '..', '..', 'docs');
    const page = readFileSync(join(root, 'reference', 'plan-contract.md'), 'utf8');
    for (const literal of [
      'context/pack.json',
      'schema_version',
      'allowed_paths',
      'deny_paths',
      'ac_checks',
      'open_questions',
      'parts',
      'blocking: true',
      'plan.md front matter is missing allowed_paths.',
      'src/**',
      'src/secret/**',
      'plan_invalid',
      'does not copy it into the worktree',
      'must be a relative path with no ".." segment and no "*" or "?".',
    ]) {
      expect(page).toContain(literal);
    }
    expect(page).not.toContain('/Users');
    expect(page).not.toContain('ghp_');
    const cli = readFileSync(join(root, 'reference', 'cli.md'), 'utf8');
    expect(cli).toContain('plan_invalid');
    expect(cli).toContain('approvable');
    const flow = readFileSync(join(root, 'flow.md'), 'utf8');
    expect(flow).toContain('an optional fifth, parts');
    expect(flow).not.toContain('front matter (ticket, base commit)');
    expect(readFileSync(join(root, 'reference', 'run-folder.md'), 'utf8')).toContain('context/pack.json');
  });
});
