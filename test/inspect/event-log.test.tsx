// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { click } from '../support/click';
import { text } from '../support/text';
import * as format from '../../ui/format';
import { EventLog } from '../../ui/views/run-detail/event-log';

const DASH = '\u2013';

const ROW4 = {
  id: 4,
  role: 'builder',
  step: 'build',
  type: 'output',
  started_at: '2026-03-01T10:04:00.000Z',
  status: null,
  input_tokens: null,
  output_tokens: null,
  cost: DASH,
};
const ROW5 = {
  id: 5,
  role: 'reviewer',
  step: 'review-1',
  type: 'usage',
  started_at: '2026-03-01T10:05:00.000Z',
  status: 'done',
  input_tokens: 92400,
  output_tokens: 6100,
  cost: '$0.21 est.',
};
const ROW6 = {
  id: 6,
  role: 'builder',
  step: 'fix-1',
  type: 'output',
  started_at: '2026-03-01T10:06:00.000Z',
  status: null,
  input_tokens: null,
  output_tokens: null,
  cost: DASH,
};
const ROW7 = {
  id: 7,
  role: null,
  step: null,
  type: 'gate',
  started_at: '2026-03-01T10:07:00.000Z',
  status: null,
  input_tokens: null,
  output_tokens: null,
  cost: DASH,
};
const ROW12 = {
  id: 12,
  role: 'builder',
  step: 'build',
  type: 'output',
  started_at: '2026-03-01T10:12:00.000Z',
  status: null,
  input_tokens: null,
  output_tokens: null,
  cost: DASH,
};
const ROWS = [ROW4, ROW5, ROW6];
const APPROVAL = {
  plan_hash: 'abc123',
  approver: 'operator',
  client: 'cli',
  approved_at: '2026-03-01T10:03:00.000Z',
};

beforeEach(() => {
  vi.spyOn(format, 'viewerZone').mockReturnValue('UTC');
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function eventRowIds(): string[] {
  return screen.getAllByTestId(/^run-detail\.log\.row\.\d+$/).map((node) => {
    const id = node.getAttribute('data-testid');
    return id === null ? '' : id.slice('run-detail.log.row.'.length);
  });
}

type Fixture = typeof ROW4 | typeof ROW5 | typeof ROW6 | typeof ROW7 | typeof ROW12;

function show(
  events: readonly (Fixture & { payload?: unknown })[],
  gaps: readonly string[] = [],
  approvals: readonly (typeof APPROVAL)[] = [],
): ReturnType<typeof render> {
  return render(<EventLog events={events} gaps={gaps} approvals={approvals} />);
}

test('events render newest first with their clock times', () => {
  show(ROWS);
  expect(eventRowIds()).toEqual(['6', '5', '4']);
  expect(text('run-detail.log.row.6.time')).toBe('10:06:00');
  expect(text('run-detail.log.row.5.time')).toBe('10:05:00');
  expect(text('run-detail.log.row.4.time')).toBe('10:04:00');
  expect(text('run-detail.log.count')).toBe('3 events \u00b7 newest first');
  expect(text('run-detail.log.row.5.status')).toBe('done');
  expect(text('run-detail.log.row.5.tokens')).toBe('92.4k / 6.1k');
  expect(text('run-detail.log.row.5.cost')).toBe('$0.21 est.');
  expect(text('run-detail.log.row.4.status')).toBe(DASH);
  expect(text('run-detail.log.row.4.tokens')).toBe(DASH);
  expect(text('run-detail.log.row.4.cost')).toBe(DASH);
});

test('times are in the viewer zone and the Time header names it', () => {
  vi.mocked(format.viewerZone).mockReturnValue('Europe/Warsaw');
  show([ROW4, { ...ROW6, started_at: '2026-07-01T22:30:00.000Z' }], [], [APPROVAL]);
  expect(text('run-detail.log.time')).toBe('Time (Europe/Warsaw)');
  expect(text('run-detail.log.row.4.time')).toBe('11:04:00');
  expect(text('run-detail.log.row.6.time')).toBe('00:30:00');
  expect(text('run-detail.log.row.approval.abc123.time')).toBe('11:03:00');
});

test('the builder role keeps events 6 and 4', () => {
  show(ROWS);
  click('run-detail.log.role.builder');
  expect(eventRowIds()).toEqual(['6', '4']);
  expect(screen.queryByTestId('run-detail.log.row.5')).toBeNull();
});

test('the build step keeps event 4', () => {
  show(ROWS);
  fireEvent.change(screen.getByTestId('run-detail.log.step'), { target: { value: 'build' } });
  expect(eventRowIds()).toEqual(['4']);
});

test('the usage type keeps event 5', () => {
  show(ROWS);
  fireEvent.change(screen.getByTestId('run-detail.log.type'), { target: { value: 'usage' } });
  expect(eventRowIds()).toEqual(['5']);
});

test('a payload that is not JSON is named and event 6 stays', () => {
  show([ROW7, ROW6], ['events.7.payload']);
  expect(text('run-detail.log.row.7.detail')).toBe('events.7.payload');
  expect(text('run-detail.log.row.6.time')).toBe('10:06:00');
});

test('a known payload is one line and a named gap still wins', () => {
  show([
    { ...ROW4, id: 2, type: 'run_status', payload: { from: 'planning', to: 'awaiting_approval' } },
    { ...ROW4, id: 1, type: 'route', payload: { flow: 'A', tier: 'T1', rule: 'label story' } },
    { ...ROW4, id: 9, type: 'gate', payload: { command: 'npm run typecheck', exit_code: 2, timed_out: false } },
    { ...ROW4, id: 15, type: 'draft_pr', payload: { number: 212 } },
    { ...ROW4, id: 6, type: 'write_scope', payload: { changes: [{ path: 'plan.md', kind: 'added' }], restored: [] } },
    {
      ...ROW4,
      id: 13,
      type: 'write_scope',
      payload: {
        changes: [
          { path: 'node_modules/.vite/deps/react.js', kind: 'added' },
          { path: 'src/App.tsx', kind: 'modified' },
          { path: 'src/index.css', kind: 'modified' },
        ],
        restored: [],
      },
    },
    { ...ROW4, id: 8, type: 'plan_contract', payload: { valid: true, approvable: true, questions: [] } },
    { ...ROW4, id: 11, type: 'worktree_install', payload: { path: '/tmp/worktrees/todo-app/BL-1', exit_code: 0 } },
    { ...ROW7, id: 7, type: 'gate', payload: { command: 'npm test', exit_code: 1, timed_out: false } },
    ROW4,
  ], ['events.7.payload']);
  expect(text('run-detail.log.row.2.detail')).toBe('planning \u2192 awaiting_approval');
  expect(text('run-detail.log.row.1.detail')).toBe('A \u00b7 T1 \u00b7 rule: label story');
  expect(text('run-detail.log.row.9.detail')).toBe('npm run typecheck \u00b7 exit 2');
  expect(text('run-detail.log.row.15.detail')).toBe('PR #212');
  expect(text('run-detail.log.row.6.detail')).toBe('plan.md added');
  expect(text('run-detail.log.row.13.detail')).toBe('src/App.tsx modified, src/index.css modified \u00b7 1 more');
  expect(text('run-detail.log.row.8.detail')).toBe('approvable');
  expect(text('run-detail.log.row.11.detail')).toBe('todo-app/BL-1 \u00b7 exit 0');
  expect(text('run-detail.log.row.7.detail')).toBe('events.7.payload');
  expect(text('run-detail.log.row.4.detail')).toBe(DASH);
});

test('follow newest puts 12 first and holds the first id when off', () => {
  const on = show(ROWS);
  expect(eventRowIds()).toEqual(['6', '5', '4']);
  on.rerender(<EventLog events={[...ROWS, ROW12]} gaps={[]} approvals={[]} />);
  expect(eventRowIds()).toEqual(['12', '6', '5', '4']);
  on.unmount();

  const off = show(ROWS);
  click('run-detail.log.follow');
  off.rerender(<EventLog events={[...ROWS, ROW12]} gaps={[]} approvals={[]} />);
  expect(eventRowIds()).toEqual(['6', '5', '4']);
  expect(screen.queryByTestId('run-detail.log.row.12')).toBeNull();
  click('run-detail.log.follow');
  expect(eventRowIds()).toEqual(['12', '6', '5', '4']);
});

test('an approvals row shows its plan hash and is not type approval', () => {
  const long = '4d96104fd0b2ebdceba6ca47fc751bdaab39f50a85fafbcccd1d62c3efec5c28';
  show(ROWS, [], [APPROVAL, { ...APPROVAL, plan_hash: long }]);
  expect(text('run-detail.log.row.approval.abc123.detail')).toBe('approvals row \u00b7 plan abc123 \u00b7 operator \u00b7 cli');
  expect(text(`run-detail.log.row.approval.${long}.detail`)).toBe('approvals row \u00b7 plan 4d96104f\u20265c28 \u00b7 operator \u00b7 cli');
  expect(text('run-detail.log.row.approval.abc123.type')).toBe(DASH);
  expect(text('run-detail.log.row.6.type')).toBe('output');
  expect(text('run-detail.log.row.5.type')).toBe('usage');
  expect(text('run-detail.log.row.4.type')).toBe('output');
});
