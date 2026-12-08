// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';

import { click } from '../support/click';
import { text } from '../support/text';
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

afterEach(cleanup);

function eventRowIds(): string[] {
  return screen.getAllByTestId(/^run-detail\.log\.row\.\d+$/).map((node) => {
    const id = node.getAttribute('data-testid');
    return id === null ? '' : id.slice('run-detail.log.row.'.length);
  });
}

type Fixture = typeof ROW4 | typeof ROW5 | typeof ROW6 | typeof ROW7 | typeof ROW12;

function show(
  events: readonly Fixture[],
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
  show(ROWS, [], [APPROVAL]);
  expect(text('run-detail.log.row.approval.abc123.detail')).toBe('approvals row \u00b7 plan abc123 \u00b7 operator \u00b7 cli');
  expect(text('run-detail.log.row.approval.abc123.type')).toBe(DASH);
  expect(text('run-detail.log.row.6.type')).toBe('output');
  expect(text('run-detail.log.row.5.type')).toBe('usage');
  expect(text('run-detail.log.row.4.type')).toBe('output');
});
