import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';

import { STARTER_RISK_TIERS } from '../../src/config/starter.js';
import { ROUTE_REFUSED_RISK_TIERS_NEXT } from '../../src/config/init-next.js';
import { route } from '../../src/router/route.js';
import type { Ticket } from '../../src/ports/ticket-source.js';

const INIT_NEXT = 'Run `factory init` from the work-repo checkout to write starter risk_tiers.';
const QUESTIONS =
  'Acceptance criteria are empty. Ask: What should be true when this ticket is done? Which existing behaviour must stay the same? How can a tester see that it worked, without reading the diff?';

function ticket(overrides: Partial<Ticket> = {}): Ticket {
  return {
    key: 'FE-123',
    summary: 'Example summary',
    description: '',
    acceptanceCriteria: 'Example criteria',
    status: 'To Do',
    ...overrides,
  };
}

const at = (path: string, overrides: Partial<Ticket> = {}) => ticket({ description: `\`${path}\``, ...overrides });

test('the init next action is the FAC-69 sentence', () => {
  expect(ROUTE_REFUSED_RISK_TIERS_NEXT).toBe(INIT_NEXT);
});

describe('route: tier of a path', () => {
  test('highest tier wins when globs overlap', () => {
    const result = route(at('src/readme.md'), STARTER_RISK_TIERS);
    expect(result).toMatchObject({
      flow: 'A',
      tier: 'T1',
      rule: 'default:A+tier:T1',
      decision: 'accept',
      reason: 'Flow A at T1.',
      next: 'factory approve FE-123',
      paths: ['src/readme.md'],
      size: 'S',
      clarity: 'clear',
      uiInvolvement: 'none',
      contractNeed: 'none',
    });
  });

  test.each([
    ['docs/guide.md', 'T0', 'default:A+tier:T0', 'Flow A at T0.'],
    ['src/todos.ts', 'T1', 'default:A+tier:T1', 'Flow A at T1.'],
  ])('%s is %s and accepted', (path, tier, rule, reason) => {
    expect(route(at(path), STARTER_RISK_TIERS)).toMatchObject({ tier, rule, reason, decision: 'accept' });
  });

  test('a T2 path is refused with one line and a next action', () => {
    expect(route(at('package.json'), STARTER_RISK_TIERS)).toMatchObject({
      tier: 'T2',
      rule: 'default:A+tier:T2',
      decision: 'refused',
      reason: 'Tier T2 is refused.',
      next: 'M2 accepts flow A or E at T0 or T1 only.',
    });
  });

  test('an unmatched path is T2', () => {
    expect(route(at('lib/util.ts'), STARTER_RISK_TIERS)).toMatchObject({
      tier: 'T2',
      rule: 'default:A+tier:unmatched',
      decision: 'refused',
      reason: 'Tier T2 is refused.',
    });
  });

  test('several paths take the highest tier', () => {
    const result = route(ticket({ description: '`docs/guide.md` and `package.json`' }), STARTER_RISK_TIERS);
    expect(result).toMatchObject({ tier: 'T2', rule: 'default:A+tier:T2', paths: ['docs/guide.md', 'package.json'] });
  });

  test('a ticket with no path is T2, and empty input yields no path', () => {
    expect(route(ticket(), STARTER_RISK_TIERS)).toMatchObject({
      tier: 'T2',
      rule: 'default:A+tier:unmatched',
      decision: 'refused',
      paths: [],
    });
    expect(route(ticket({ summary: '', description: '', acceptanceCriteria: '' }), STARTER_RISK_TIERS).paths).toEqual([]);
  });
});

describe('route: path extraction', () => {
  test.each([
    ['`src/todos.ts`', ['src/todos.ts']],
    ['`./src/todos.ts`', ['src/todos.ts']],
    ['Edit package.json now', ['package.json']],
    ['`src/readme.md` and `docs/guide.md`', ['src/readme.md', 'docs/guide.md']],
    ['`https://example.com/src/a.ts`', []],
    ['`/src/todos.ts`', []],
    ['`../src/todos.ts`', []],
    ['`src/../todos.ts`', []],
  ])('description %j gives %j', (description, paths) => {
    expect(route(ticket({ description }), STARTER_RISK_TIERS).paths).toEqual(paths);
  });

  test('a label is not a path', () => {
    expect(route(ticket({ labels: ['src/todos.ts'] }), STARTER_RISK_TIERS).paths).toEqual([]);
  });
});

describe('route: flow', () => {
  test('a label beats a keyword', () => {
    const labelled = route(at('src/todos.ts', { description: '`src/todos.ts` api contract', labels: ['bug'] }), STARTER_RISK_TIERS);
    expect(labelled).toMatchObject({ flow: 'E', rule: 'label:bug+tier:T1' });
    const keyword = route(ticket({ description: '`src/todos.ts` api contract' }), STARTER_RISK_TIERS);
    expect(keyword).toMatchObject({ flow: 'D', rule: 'keyword:api contract+tier:T1', contractNeed: 'contract' });
  });

  test('label order, keyword table order and the default', () => {
    const in1 = (labels: string[], description = '`src/todos.ts`') =>
      route(ticket({ description, labels }), STARTER_RISK_TIERS);
    expect(in1(['chore', 'flow-d']).flow).toBe('H');
    expect(in1(['m2', 'flow-d']).flow).toBe('D');
    expect(in1([], '`src/todos.ts` prototype for a spike')).toMatchObject({ flow: 'G', rule: 'keyword:spike+tier:T1' });
    expect(in1([], '`src/todos.ts` fix the bug in review')).toMatchObject({ flow: 'A', rule: 'default:A+tier:T1' });
  });

  test('flow B is gone: its label and phrases leave the other signals to decide (FAC-327)', () => {
    const of = (overrides: Partial<Ticket>) => route(at('src/todos.ts', overrides), STARTER_RISK_TIERS);
    const accepted = { flow: 'A', rule: 'default:A+tier:T1', decision: 'accept' };
    expect(of({ labels: ['flow-b'] })).toMatchObject(accepted);
    expect(of({ summary: 'A large story in parallel worktrees' })).toMatchObject(accepted);
    expect(of({ labels: ['flow-b', 'bug'] })).toMatchObject({ flow: 'E', rule: 'label:bug+tier:T1' });
  });

  test.each<Partial<Ticket>>([
    {},
    { labels: [' Epic ', 'bug', 'needs-env'] },
    { labels: ['refinement', 'epic'] },
    { acceptanceCriteria: '' },
    { description: '`package.json`' },
  ])('an epic is refused before any other signal (%o)', (overrides) => {
    for (const refined of [false, true]) {
      const result = route(at('src/todos.ts', { labels: ['epic'], ...overrides }), STARTER_RISK_TIERS, { refined });
      expect(result).toMatchObject({
        flow: 'A',
        decision: 'refused',
        reason: 'Epics are not supported yet.',
        next: 'Run factory plan on a ticket of the epic, or remove the epic label from FE-123.',
      });
      expect(result.rule).toMatch(/^label:epic\+tier:/);
    }
  });

  test.each([
    ['flow-d', 'D'],
    ['flow-g', 'G'],
  ])('label %s is refused as flow %s', (label, flow) => {
    expect(route(at('src/todos.ts', { labels: [label] }), STARTER_RISK_TIERS)).toMatchObject({
      flow,
      decision: 'refused',
      reason: `Flow ${flow} is refused.`,
      next: 'M2 does not run this flow.',
    });
  });

  test('label flow-e is accepted at T1', () => {
    expect(route(at('src/todos.ts', { labels: ['flow-e'] }), STARTER_RISK_TIERS)).toMatchObject({
      flow: 'E',
      tier: 'T1',
      rule: 'label:flow-e+tier:T1',
      decision: 'accept',
      reason: 'Flow E at T1.',
      next: 'factory approve FE-123',
    });
  });

  test('label flow-f is refused toward factory review', () => {
    expect(route(at('src/todos.ts', { labels: ['flow-f'] }), STARTER_RISK_TIERS)).toMatchObject({
      flow: 'F',
      decision: 'refused',
      reason: 'Flow F is refused.',
      next: 'factory review <PR>',
    });
  });
});

describe('route: flow H (FAC-242)', () => {
  const chore = (description: string, overrides: Partial<Ticket> = {}) =>
    route(ticket({ description, labels: ['chore'], ...overrides }), STARTER_RISK_TIERS);

  test.each([
    'Bump the dev dependency `eslint` from `9.39.5` to `9.39.6` in `package.json`.',
    'Bump `eslint` 9.39.5 -> 9.40.0 in `package.json`, `package-lock.json`, `pnpm-lock.yaml` and `yarn.lock`.',
    'Bump the dev dependency `eslint` to the latest patch.',
    'Run lint autofix on `eslint.config.js`.',
    'Fix `docs/guide.md`. No new dependencies, no major bump, nothing in `dependencies` changes.',
    'Lint autofix: add the `argsIgnorePattern` option to `eslint.config.js`.',
  ])('%j is accepted at T0', (description) => {
    expect(chore(description)).toMatchObject({
      flow: 'H',
      tier: 'T0',
      rule: 'label:chore+tier:T0',
      decision: 'accept',
      reason: 'Flow H at T0.',
      next: 'factory approve FE-123',
    });
  });

  test.each([
    ['Bump `eslint` from `9.x` to `10.0.0` in `package.json`.', 'major'],
    ['Bump `eslint@9.39.5` → `eslint@10.0.0`.', 'major'],
    ['A major version bump of `eslint`.', 'major'],
    ['Add `react-query` to `dependencies`.', 'runtime'],
    ['Bump a runtime dependency in `package.json`.', 'runtime'],
    ['Add a new package.', 'new-package'],
    ['Install the dev dependency `zod`.', 'new-package'],
    ['Add `zod` to devDependencies.', 'new-package'],
  ])('%j is refused as T2 (%s)', (description, signal) => {
    const reasons: Record<string, string> = {
      major: 'A major version bump is T2, so flow H refuses it.',
      runtime: 'A runtime dependency change is T2, so flow H refuses it.',
      'new-package': 'A new package is T2, so flow H refuses it.',
    };
    expect(chore(description)).toMatchObject({
      tier: 'T2',
      rule: `label:chore+chore:${signal}`,
      decision: 'refused',
      reason: reasons[signal],
    });
  });

  test('a T1 path stays refused, and a T2 path beside the manifest stays T2', () => {
    expect(chore('`src/todos.ts`')).toMatchObject({
      tier: 'T1',
      rule: 'label:chore+tier:T1',
      decision: 'refused',
      reason: 'H runs only at T0.',
    });
    expect(chore('`package.json` and `tsconfig.json`')).toMatchObject({ tier: 'T2', reason: 'Tier T2 is refused.' });
  });

  test('the signals apply to flow H only', () => {
    const result = route(at('src/todos.ts', { summary: 'Add a new dependency, major bump' }), STARTER_RISK_TIERS);
    expect(result).toMatchObject({ flow: 'A', decision: 'accept', rule: 'default:A+tier:T1' });
  });
});

describe('route: order of the decisions', () => {
  test('empty acceptance criteria of a chore stop with the questions, before the T2 refusal', () => {
    for (const acceptanceCriteria of ['', '   ']) {
      expect(route(at('tsconfig.json', { acceptanceCriteria, labels: ['chore'] }), STARTER_RISK_TIERS)).toMatchObject({
        decision: 'needs_human',
        clarity: 'vague',
        reason: QUESTIONS,
        next: QUESTIONS,
      });
    }
  });

  test('incomplete risk_tiers come first, whatever the labels, paths or criteria', () => {
    const incomplete = [
      undefined,
      {},
      { T0: ['docs/**'], T1: [], T2: ['package.json'] },
      { T0: ['docs/**'], T1: ['src/**'] },
      { high: ['src/**'] },
    ];
    for (const tiers of incomplete) {
      const result = route(at('src/todos.ts', { labels: ['epic'], acceptanceCriteria: '' }), tiers);
      expect(result).toMatchObject({
        flow: 'A',
        tier: 'T2',
        rule: 'risk_tiers_missing',
        decision: 'refused',
        reason: 'risk_tiers is empty or missing. T0, T1 and T2 must each be a non-empty list.',
        next: INIT_NEXT,
        paths: [],
      });
    }
  });

  test('an extra key in risk_tiers is ignored', () => {
    const result = route(at('src/todos.ts'), { ...STARTER_RISK_TIERS, high: ['**/*'] });
    expect(result).toMatchObject({ tier: 'T1', rule: 'default:A+tier:T1' });
  });

  test('the same ticket routes twice to the same result', () => {
    const t = at('src/readme.md', { labels: ['m2'] });
    expect(route(t, STARTER_RISK_TIERS)).toEqual(route(t, STARTER_RISK_TIERS));
  });
});

describe('route: flow C (FAC-254)', () => {
  const VAGUE_NEXT = 'Run factory refine FE-123. Or make the acceptance criteria testable in the ticket, then run factory plan FE-123 again.';

  test.each([
    [{ acceptanceCriteria: ' ' }, 'flow-c:empty-criteria+tier:T1', 'The acceptance criteria are empty.', `Run factory refine FE-123. ${QUESTIONS}`],
    [{ acceptanceCriteria: '1. The page looks good.' }, 'flow-c:vague:looks good+tier:T1', 'The acceptance criteria are vague (`looks good`).', VAGUE_NEXT],
    [{ acceptanceCriteria: 'Copy: TBD', labels: ['bug'] }, 'flow-c:vague:tbd+tier:T1', 'The acceptance criteria are vague (`tbd`).', VAGUE_NEXT],
    [
      { acceptanceCriteria: '1. The list is sorted.\n2. Which order do we want?\n' },
      'flow-c:open-question+tier:T1',
      'The ticket has an open question.',
      'Run factory refine FE-123. Or answer the open question in the ticket, then run factory plan FE-123 again.',
    ],
    [
      { description: '`src/todos.ts`\n\n## Open UX questions\n\n- Icon or text' },
      'flow-c:open-question+tier:T1',
      'The ticket has an open question.',
      'Run factory refine FE-123. Or answer the open question in the ticket, then run factory plan FE-123 again.',
    ],
    [
      { description: '`src/app.css`' },
      'flow-c:ui-without-mockup+tier:T1',
      'The ticket changes UI files and has no approved mockup.',
      'Run factory refine FE-123. Or attach the approved mockup with factory plan FE-123 --mockup <file>.',
    ],
    [
      { labels: ['refinement'] },
      'label:refinement+tier:T1',
      'The ticket asks for refinement (label:refinement).',
      'Run factory refine FE-123. Or refine the ticket yourself and remove that label or word, then run factory plan FE-123 again.',
    ],
  ])('%o is accepted as flow C', (overrides, rule, reason, next) => {
    expect(route(at('src/todos.ts', overrides), STARTER_RISK_TIERS)).toMatchObject({ flow: 'C', decision: 'accept', rule, reason, next });
  });

  test('a T2 ticket and a ticket with no path are accepted too', () => {
    expect(route(at('package.json', { acceptanceCriteria: '' }), STARTER_RISK_TIERS)).toMatchObject({ flow: 'C', tier: 'T2', decision: 'accept' });
    expect(route(ticket({ acceptanceCriteria: 'tbd' }), STARTER_RISK_TIERS)).toMatchObject({ flow: 'C', tier: 'T2', decision: 'accept' });
  });

  test.each([
    [{ acceptanceCriteria: 'An empty cell shows `TBD`.' }, 'default:A+tier:T1'],
    [{ description: '`src/todos.ts` Open questions: none.' }, 'default:A+tier:T1'],
    [{ description: '`src/todos.ts` There are no open questions. Is it slow?' }, 'default:A+tier:T1'],
    [{ description: 'Wrong colour in `src/app.css`', labels: ['bug'] }, 'label:bug+tier:T1'],
  ])('%o needs no refinement', (overrides, rule) => {
    expect(route(at('src/todos.ts', overrides), STARTER_RISK_TIERS)).toMatchObject({ decision: 'accept', rule });
  });

  test('an approved mockup or an approved flow C run lets the ticket through to flow A', () => {
    const ui = at('src/app.css');
    expect(route(ui, STARTER_RISK_TIERS, { mockup: true })).toMatchObject({ flow: 'A', uiInvolvement: 'ui', rule: 'default:A+tier:T1' });
    expect(route(ui, STARTER_RISK_TIERS, { refined: true })).toMatchObject({ flow: 'A', decision: 'accept' });
    const labelled = at('src/todos.ts', { labels: ['refinement', 'bug'], acceptanceCriteria: 'tbd' });
    expect(route(labelled, STARTER_RISK_TIERS, { refined: true })).toMatchObject({ flow: 'E', rule: 'label:bug+tier:T1' });
  });

  test('an approved ticket that names no path is T1, and a named T2 or unmatched path stays T2 (FAC-268)', () => {
    const refined = (overrides: Partial<Ticket>) => route(ticket(overrides), STARTER_RISK_TIERS, { refined: true });
    expect(refined({})).toMatchObject({ flow: 'A', tier: 'T1', rule: 'default:A+tier:refined', decision: 'accept', paths: [] });
    expect(refined({ labels: ['bug'] })).toMatchObject({ flow: 'E', rule: 'label:bug+tier:refined', decision: 'accept' });
    expect(refined({ labels: ['chore'] })).toMatchObject({ flow: 'H', tier: 'T0' });
    expect(refined({ description: '`package.json`' })).toMatchObject({ rule: 'default:A+tier:T2', decision: 'refused' });
    expect(refined({ description: '`vite.config.ts`' })).toMatchObject({ rule: 'default:A+tier:unmatched', decision: 'refused' });
  });

  test('slash text in an approved ticket is not a path, and the plan is then checked (FAC-268)', () => {
    const of = (description: string, refined = true, labels: string[] = []) => route(ticket({ description, labels }), STARTER_RISK_TIERS, { refined });
    for (const text of ['Show loading/empty/error and/or a hint.', 'Show `loading/empty/error`.', 'See infra/terraform.']) {
      expect(of(text)).toMatchObject({ tier: 'T1', decision: 'accept', paths: [], checkPlanTier: true });
    }
    expect(of('Show loading/empty in `src/todos.ts`.')).toMatchObject({ tier: 'T1', paths: ['src/todos.ts'], checkPlanTier: true });
    expect(of('Change `src/todos.ts`.')).toMatchObject({ tier: 'T1', checkPlanTier: false });
    expect(of('Tidy and/or bump.', true, ['chore'])).toMatchObject({ tier: 'T0', checkPlanTier: false });
    expect(of('Change .github/workflows.')).toMatchObject({ tier: 'T2', decision: 'refused' });
    expect(of('Change infra/main.tf.')).toMatchObject({ tier: 'T2', decision: 'refused' });
    expect(of('Show loading/empty/error.', false)).toMatchObject({ tier: 'T2', decision: 'refused', checkPlanTier: false });
  });

  test.each<[Partial<Ticket>, string]>([
    [{}, 'command:refine+tier:T1'],
    [{ description: '`package.json`' }, 'command:refine+tier:T2'],
    [{ labels: ['epic'] }, 'command:refine+tier:T1'],
    [{ labels: ['chore'] }, 'command:refine+tier:T1'],
    [{ labels: ['review'], acceptanceCriteria: '' }, 'command:refine+tier:T1'],
    [{ labels: ['bug', 'needs-env'] }, 'command:refine+tier:T1'],
    [{ labels: ['refinement'] }, 'label:refinement+tier:T1'],
    [{ labels: ['epic'], acceptanceCriteria: 'tbd' }, 'flow-c:vague:tbd+tier:T1'],
  ])('factory refine gets flow C for %o, with the rule %s (FAC-327)', (overrides, rule) => {
    expect(route(at('src/todos.ts', overrides), STARTER_RISK_TIERS, { refine: true })).toMatchObject({ flow: 'C', decision: 'accept', rule });
  });

  test('stacked flows come in the order C, D, then A or E', () => {
    const flowOf = (labels: string[], overrides: Partial<Ticket> = {}) => route(at('src/todos.ts', { labels, ...overrides }), STARTER_RISK_TIERS).flow;
    expect(flowOf(['bug', 'contract', 'refinement'])).toBe('C');
    expect(flowOf(['bug', 'contract'])).toBe('D');
    expect(flowOf(['bug', 'flow-a'])).toBe('E');
    expect(flowOf(['contract'], { acceptanceCriteria: 'tbd' })).toBe('C');
    expect(flowOf(['chore', 'refinement'])).toBe('H');
    expect(flowOf(['review'], { acceptanceCriteria: 'tbd' })).toBe('F');
  });
});

describe('router docs', () => {
  test('router docs state the overlap rule, the tables and the init sentence', () => {
    const root = join(import.meta.dirname, '..', '..', 'docs', 'reference');
    const router = readFileSync(join(root, 'router.md'), 'utf8');
    for (const literal of [
      'src/readme.md',
      '**/*.md',
      'src/**',
      'T2 > T1 > T0',
      'tier:unmatched',
      '`chore`',
      '`epic`',
      'api contract',
      INIT_NEXT,
      'The Developer confirms the route by approving the plan. There is no separate confirmation step.',
    ]) {
      expect(router).toContain(literal);
    }
    expect(router).not.toContain('/Users');
    expect(router).not.toContain('ghp_');
    const cli = readFileSync(join(root, 'cli.md'), 'utf8');
    expect(cli).toContain('route_refused');
    expect(cli).toContain('route_questions');
    expect(cli).not.toContain('starts a flow A run');
    expect(readFileSync(join(root, 'sandbox.md'), 'utf8')).toContain('risk_tiers');
  });
});

describe('route: a bug that needs a deployed app or other repositories (FAC-126)', () => {
  const bug = (overrides: Partial<Ticket> = {}) => at('src/todos.ts', { labels: ['bug'], ...overrides });

  test.each([
    [{ labels: ['bug', 'needs-env'] }, 'deployed-only:label:needs-env'],
    [{ labels: ['bug', ' Deployed-Only '] }, 'deployed-only:label:deployed-only'],
    [{ labels: ['cross-repo', 'bug'] }, 'deployed-only:label:cross-repo'],
    [{ description: 'Fails Only On\nStaging.' }, 'deployed-only:phrase:only on staging'],
    [{ summary: 'Broken only in production' }, 'deployed-only:phrase:only in production'],
    [{ description: 'Seen only when deployed.' }, 'deployed-only:phrase:only when deployed'],
    [{ description: 'The backend repo returns 500.' }, 'deployed-only:phrase:backend repo'],
    [{ acceptanceCriteria: 'Needs the API change.' }, 'deployed-only:phrase:needs the api change'],
    [{ links: ['https://github.com/acme/web/pull/1', 'https://github.com/acme/api/issues/2'] }, 'deployed-only:links:repos'],
    [{ description: 'See https://github.com/acme/web and git@gitlab.com:acme/api.git' }, 'deployed-only:links:repos'],
  ])('%o stops as needs_human', (overrides, rule) => {
    expect(route(bug(overrides), STARTER_RISK_TIERS)).toMatchObject({ flow: 'E', decision: 'needs_human', rule });
  });

  test('the reason names the signal and the next action names both ways out', () => {
    expect(route(bug({ description: 'Fails only on staging.' }), STARTER_RISK_TIERS)).toMatchObject({
      reason: 'This bug needs a deployed app or another repository (phrase `only on staging`), which factory cannot reach.',
      next: 'Attach evidence with factory plan FE-123 --replace --evidence <file>, or handle it by hand and run factory abandon FE-123.',
    });
  });

  test('the signal comes before the T2 and empty-criteria stops', () => {
    const result = route(ticket({ labels: ['bug', 'needs-env'], acceptanceCriteria: '' }), STARTER_RISK_TIERS);
    expect(result).toMatchObject({ tier: 'T2', decision: 'needs_human', rule: 'deployed-only:label:needs-env' });
  });

  test.each([
    { description: '`src/todos.ts` fails on a reload.' },
    { links: ['FE-456', 'https://github.com/acme/web/pull/1', 'https://github.com/Acme/web.git'] },
    { description: '`src/todos.ts` https://github.com/acme/web https://github.com/user-attachments/assets/abc' },
  ])('no signal in %o leaves the route unchanged', (overrides) => {
    expect(route(bug(overrides), STARTER_RISK_TIERS)).toMatchObject({ decision: 'accept', rule: 'label:bug+tier:T1' });
  });

  test('a signal on a ticket that is not a bug changes nothing', () => {
    const result = route(at('src/todos.ts', { labels: ['needs-env'], summary: 'only on staging' }), STARTER_RISK_TIERS);
    expect(result).toMatchObject({ flow: 'A', decision: 'accept', rule: 'default:A+tier:T1' });
  });
});
