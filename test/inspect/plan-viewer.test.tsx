// @vitest-environment jsdom
import { cleanup, screen, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, expect, test } from 'vitest';

import { token } from '../../ui/components/highlighted-text.css';
import { EMPTY_TOTALS, runDetailBody } from '../support/inspect-fixtures';
import { server } from '../support/msw';
import { openAt } from '../support/render-routes';
import { click } from '../support/click';
import { see, text } from '../support/text';

afterEach(() => {
  cleanup();
});

const PLAN = `b71d04c3${'a'.repeat(56)}`;
const APPROVED = `9f2c1a7e${'b'.repeat(56)}`;
const YAML = 'allowed_paths:\n  - src/list.ts';
const BODY = [
  '# Goal',
  '',
  'Keep the filter.',
  '',
  '| Col | Val |',
  '| --- | --- |',
  '| A | one |',
  '',
  '- item',
  '',
  'Use `code`.',
  '',
  'tail of the plan',
].join('\n');
const FILE = `---\n${YAML}\n---\n${BODY}`;
const DOT = '\u00b7';

interface PlanMd {
  state: 'ok' | 'missing' | 'unreadable' | 'expired' | 'pending';
  text: string | null;
  front_matter: string | null;
  body: string | null;
  lines: number | null;
  bytes: number | null;
}

interface PlanOutputs {
  gap: boolean;
  ac_count: number;
  test_count: number;
  manual_count: number;
  plan_hash: string | null;
  per_test: 'on' | 'off';
  approval: 'approved' | 'awaiting' | 'changed';
  approved_hash: string | null;
  approver: string | null;
  client: string | null;
  approved_at: string | null;
  ticket: string | null;
}

function planOutputs(over: Partial<PlanOutputs> = {}): PlanOutputs {
  return {
    gap: false,
    ac_count: 1,
    test_count: 1,
    manual_count: 0,
    plan_hash: `9f2c1a7e${'c'.repeat(56)}`,
    per_test: 'off',
    approval: 'approved',
    approved_hash: APPROVED,
    approver: 'operator',
    client: 'cli',
    approved_at: '2026-12-01T11:04:02.000Z',
    ticket: 'FE-123',
    ...over,
  };
}

function planMd(over: Partial<PlanMd> = {}): PlanMd {
  return {
    state: 'ok',
    text: FILE,
    front_matter: YAML,
    body: BODY,
    lines: 12,
    bytes: 6963,
    ...over,
  };
}

function show(options: {
  step?: string;
  plan?: PlanMd | null;
  outputs?: PlanOutputs | null;
  outputState?: 'running' | 'stopped' | null;
  omitPlanMd?: boolean;
}): void {
  const step = options.step ?? 'plan';
  const running = options.outputState === 'running';
  const stepBody: Record<string, unknown> = {
    prompt: 'Write the plan.',
    diff: null,
    plan: [],
    review: [],
    gaps: [],
    plan_outputs: options.outputs === undefined ? planOutputs() : options.outputs,
    outputs: {
      state: options.outputState ?? null,
      run_status: null,
      exit_reason: null,
      next_command: null,
      pending: running ? ['ACs', 'Plan hash', 'Approval'] : [],
    },
  };
  if (options.omitPlanMd !== true) stepBody.plan_md = options.plan === undefined ? planMd() : options.plan;
  server.use(
    http.get('/api/server', () => HttpResponse.json({
      schema_version: 1,
      server: { host: '127.0.0.1', port: 4317, factory_version: '0.1.0', db_schema_version: 1, poll_interval_ms: 1000 },
    })),
    http.get('/api/runs/:runId/steps/:step/:attempt/conversation', () => HttpResponse.json({
      schema_version: 1,
      conversation: {
        stem: step,
        live: false,
        secrets: 0,
        empty_reason: 'missing',
        prompt_path: `prompts/${step}.md`,
        prompt_bytes: null,
        records: [],
      },
    })),
    http.get('/api/runs/:runId/steps/:step/:attempt/screenshots', () => HttpResponse.json({
      schema_version: 1,
      screenshots: { stem: step, state: 'empty', dir: `evidence/screenshots/${step}`, removed_at: null, removed_files: 0, shots: [] },
    })),
    http.get('/api/runs/:runId/steps/:step/:attempt', () => HttpResponse.json({ schema_version: 1, step: stepBody })),
    http.get('/api/runs/:runId', () => HttpResponse.json({
      schema_version: 1,
      run: {
        ...runDetailBody().run,
        run_id: 'run_0001',
        steps: [{
          step,
          attempt: 1,
          role: step === 'plan' ? 'planner' : 'builder',
          model: null,
          purpose: null,
          exit_reason: null,
          status: 'done',
          started_at: '2026-12-01T00:01:00.000Z',
          ended_at: '2026-12-01T00:02:00.000Z',
          usage: EMPTY_TOTALS,
        }],
      },
    })),
  );
  openAt(`/runs/run_0001/steps/${step}/1`);
}

test('Rendered is the default and shows the front matter and the body', async () => {
  show({});
  expect(await see('step-detail.plan-viewer.meta')).toBe(`Rendered from plan.md ${DOT} read-only ${DOT} sha256 9f2c1a7e.. ${DOT} 12 lines ${DOT} 6.8 KB`);
  const matter = screen.getByTestId('step-detail.plan-viewer.front-matter');
  expect(text('step-detail.plan-viewer.front-matter')).toBe(`---\n${YAML}\n---`);
  expect(matter.querySelector(`.${CSS.escape(token.property)}`)?.textContent).toBe('allowed_paths');
  expect(matter.querySelector(`.${CSS.escape(token.string)}`)?.textContent).toBe('src/list.ts');
  expect(matter.querySelector(`.${CSS.escape(token.fence)}`)?.textContent).toBe('---');
  expect(text('step-detail.plan-viewer.body')).toContain('Goal');
  expect(screen.getByTestId('step-detail.plan-viewer.toggle').getAttribute('data-state')).toBe('rendered');
});

test('Raw shows the file text and hides the front matter', async () => {
  show({});
  expect(await see('step-detail.plan-viewer.front-matter')).toBe(`---\n${YAML}\n---`);
  click('step-detail.plan-viewer.toggle.raw');
  expect(text('step-detail.plan-viewer.raw')).toBe(FILE);
  expect(screen.queryByTestId('step-detail.plan-viewer.front-matter')).toBeNull();
  click('step-detail.plan-viewer.toggle.rendered');
  expect(text('step-detail.plan-viewer.front-matter')).toBe(`---\n${YAML}\n---`);
});

test('a GFM table, a list item and inline code render in the body', async () => {
  show({});
  const body = await screen.findByTestId('step-detail.plan-viewer.body');
  expect(within(body).getByRole('cell', { name: 'one' }).textContent).toBe('one');
  expect(within(body).getByRole('listitem').textContent).toBe('item');
  expect(within(body).getByText('code').tagName).toBe('CODE');
});

test('a long plan expands and collapses in place', async () => {
  show({ plan: planMd({ lines: 41 }) });
  expect(await see('step-detail.plan-viewer.expand')).toBe('Show full plan (41 lines) \u2193');
  expect(screen.getByTestId('step-detail.plan-viewer.expand').getAttribute('aria-expanded')).toBe('false');
  expect(text('step-detail.plan-viewer.body')).toContain('tail of the plan');
  click('step-detail.plan-viewer.expand');
  expect(text('step-detail.plan-viewer.expand')).toBe('Show less \u2191');
  expect(screen.getByTestId('step-detail.plan-viewer.expand').getAttribute('aria-expanded')).toBe('true');
  click('step-detail.plan-viewer.expand');
  expect(text('step-detail.plan-viewer.expand')).toBe('Show full plan (41 lines) \u2193');
});

test('a plan that fits the preview has no expand bar', async () => {
  show({ plan: planMd({ lines: 40 }) });
  expect(await see('step-detail.plan-viewer.body')).toContain('Goal');
  expect(screen.queryByTestId('step-detail.plan-viewer.expand')).toBeNull();
});

test('a changed approval names both hashes and keeps the plan card badge', async () => {
  show({
    plan: planMd({ lines: 12, bytes: 6963 }),
    outputs: planOutputs({ approval: 'changed', plan_hash: PLAN, approved_hash: APPROVED }),
  });
  const callout = `HASH MISMATCH The plan.md shown below is the file on disk now (sha256 b71d04c3..). It is not the version that was approved (sha256 9f2c1a7e..), so the approval no longer applies.`;
  expect(await see('step-detail.plan-viewer.mismatch')).toBe(callout);
  expect(text('step-detail.plan-viewer.meta')).toBe(`Rendered from plan.md on disk ${DOT} read-only ${DOT} sha256 b71d04c3.. ${DOT} 12 lines ${DOT} 6.8 KB`);
  expect(text('step-detail.outputs.approval')).toBe('plan changed since approval');
});

test('an approved plan has no hash mismatch callout', async () => {
  show({ outputs: planOutputs({ approval: 'approved' }) });
  expect(await see('step-detail.plan-viewer.meta')).toBe(`Rendered from plan.md ${DOT} read-only ${DOT} sha256 9f2c1a7e.. ${DOT} 12 lines ${DOT} 6.8 KB`);
  expect(screen.queryByTestId('step-detail.plan-viewer.mismatch')).toBeNull();
});

test('missing, unreadable and expired plans share the empty panel', async () => {
  const reasons = {
    missing: 'The plan step failed before it wrote plan.md, or the file is not in the run folder.',
    unreadable: 'plan.md is on disk but cannot be read as UTF-8.',
    expired: 'plan.md is gone. The run ended 30 days or more ago, or a retention_cleaned event lists it.',
  } as const;
  for (const state of ['missing', 'unreadable', 'expired'] as const) {
    cleanup();
    show({
      plan: planMd({ state, text: null, front_matter: null, body: null, lines: null, bytes: null }),
    });
    expect(await see('step-detail.plan-viewer.empty')).toBe('No plan.md to show');
    expect(text('step-detail.plan-viewer.empty.why')).toBe(reasons[state]);
    expect(text('step-detail.plan-viewer.empty.prompt')).toBe('runs/run_0001/prompts/plan.md → Request and prompt');
  }
});

test('a running plan step keeps outputs pending and shows PLAN.MD pending', async () => {
  show({
    plan: planMd({ state: 'pending', text: null, front_matter: null, body: null, lines: null, bytes: null }),
    outputState: 'running',
  });
  expect(await see('step-detail.outputs.pending')).toBe('outputs pending');
  expect(text('step-detail.plan-viewer.pending')).toBe('pending');
  expect(screen.queryByTestId('step-detail.plan-viewer.body')).toBeNull();
});

test('a build step does not render the plan viewer', async () => {
  show({ step: 'build', omitPlanMd: true, outputs: null });
  expect(await see('step-detail.prompt.body')).toBe('Write the plan.');
  expect(screen.queryByTestId('step-detail.plan-viewer')).toBeNull();
});

function fenceByLang(body: HTMLElement, lang: string): HTMLElement {
  const node = body.querySelector(`pre code.language-${lang}`);
  if (!(node instanceof HTMLElement)) throw new Error(`missing fence ${lang}`);
  return node;
}

test('supported plan fences highlight and other code stays plain', async () => {
  const body = [
    '```json',
    '{"ok": true, "tag": "<b>raw</b>"}',
    '```',
    '',
    '```yaml',
    'path: src/list.ts',
    '```',
    '',
    '```yml',
    'ok: true',
    '```',
    '',
    '```diff',
    '--- a/src/list.ts',
    '+++ b/src/list.ts',
    '@@ -1 +1 @@',
    '-old',
    '+new',
    '```',
    '',
    '```bash',
    'echo hi',
    '```',
    '',
    '```sh',
    'ls',
    '```',
    '',
    '```shell',
    'pwd',
    '```',
    '',
    '```typescript',
    'export function greet(): string { return "ok"; }',
    '```',
    '',
    '```ts',
    'const n: number = 1;',
    '```',
    '',
    '```js',
    'const x = 1;',
    '```',
    '',
    '```python',
    'print(1)',
    '```',
    '',
    '```',
    'plain fence',
    '```',
    '',
    '    indented block',
    '',
    'Use `inline`.',
    '',
    '| Col | Val |',
    '| --- | --- |',
    '| A | one |',
  ].join('\n');
  show({ plan: planMd({ text: body, front_matter: null, body, lines: 40 }) });
  const view = await screen.findByTestId('step-detail.plan-viewer.body');
  expect(within(view).getByRole('cell', { name: 'one' }).textContent).toBe('one');
  expect(within(view).getByText('inline').tagName).toBe('CODE');
  expect(within(view).getByText('inline').querySelector('span')).toBeNull();

  const json = fenceByLang(view, 'json');
  expect(json.textContent).toContain('"ok"');
  expect(json.querySelector(`.${CSS.escape(token.property)}`)?.textContent).toBe('"ok"');
  expect(json.querySelector(`.${CSS.escape(token.atom)}`)?.textContent).toBe('true');
  expect(json.querySelector('b')).toBeNull();
  expect(json.textContent).toContain('<b>raw</b>');

  expect(fenceByLang(view, 'yaml').querySelector(`.${CSS.escape(token.property)}`)?.textContent).toBe('path');
  expect(fenceByLang(view, 'yml').querySelector(`.${CSS.escape(token.property)}`)?.textContent).toBe('ok');
  expect(fenceByLang(view, 'diff').querySelector(`.${CSS.escape(token.inserted)}`)?.textContent).toContain('+new');
  expect(fenceByLang(view, 'bash').querySelector(`.${CSS.escape(token.atom)}`)?.textContent).toBe('echo');
  expect(fenceByLang(view, 'sh').querySelector(`.${CSS.escape(token.property)}`)?.textContent).toBe('ls');
  expect(fenceByLang(view, 'shell').querySelector(`.${CSS.escape(token.atom)}`)?.textContent).toBe('pwd');
  expect(fenceByLang(view, 'typescript').querySelector(`.${CSS.escape(token.property)}`)?.textContent).toBe('greet');
  expect(fenceByLang(view, 'ts').querySelector(`.${CSS.escape(token.atom)}`)?.textContent).toBe('const');

  const js = fenceByLang(view, 'js');
  expect(js.textContent).toContain('const x = 1;');
  expect(js.querySelector('span')).toBeNull();
  const python = fenceByLang(view, 'python');
  expect(python.textContent).toContain('print(1)');
  expect(python.querySelector('span')).toBeNull();

  const unlabeled = Array.from(view.querySelectorAll('pre code')).find((node) => node.textContent?.includes('plain fence'));
  expect(unlabeled?.querySelector('span')).toBeNull();
  const indented = Array.from(view.querySelectorAll('pre code')).find((node) => node.textContent?.includes('indented block'));
  expect(indented?.querySelector('span')).toBeNull();
});

test('raw HTML and javascript links stay inert', async () => {
  const hostile = [
    '<script>alert(1)</script>',
    '',
    '<img src=x onerror=alert(1)>',
    '',
    '![alt](https://evil.example/a.png)',
    '',
    '[js](javascript:alert(1))',
    '',
    '[ok](https://example.com/plan)',
  ].join('\n');
  show({ plan: planMd({ text: hostile, front_matter: null, body: hostile, lines: 9 }) });
  const body = await screen.findByTestId('step-detail.plan-viewer.body');
  expect(body.querySelector('script')).toBeNull();
  expect(body.querySelector('img')).toBeNull();
  expect(body.querySelector('[onerror]')).toBeNull();
  expect(body.querySelector('a[href^="javascript:"]')).toBeNull();
  const link = body.querySelector('a');
  expect(link?.getAttribute('href')).toBe('https://example.com/plan');
  expect(link?.getAttribute('rel')).toBe('noreferrer');
  expect(body.textContent).toContain('alert(1)');
  expect(body.textContent).toContain('alt');
});
