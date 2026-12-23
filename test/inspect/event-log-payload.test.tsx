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
  type: 'run_stop',
  started_at: '2026-03-01T10:04:00.000Z',
  ended_at: '2026-03-01T10:04:02.000Z',
  status: null,
  input_tokens: null,
  output_tokens: null,
  cost: DASH,
  payload: { next: 'factory resume FE-123', fields: ['reason'] },
};
const ROW5 = {
  id: 5,
  role: 'reviewer',
  step: 'review-1',
  type: 'usage',
  started_at: '2026-03-01T10:05:00.000Z',
  ended_at: null,
  status: 'done',
  input_tokens: 92400,
  output_tokens: 6100,
  cost: '$0.21 est.',
  payload: null,
};
const ROW6 = {
  id: 6,
  role: 'builder',
  step: 'fix-1',
  type: 'write_scope',
  started_at: '2026-03-01T10:06:00.000Z',
  ended_at: '2026-03-01T10:06:01.000Z',
  status: null,
  input_tokens: null,
  output_tokens: null,
  cost: DASH,
  payload: { restored: [], changes: [{ path: 'plan.md', kind: 'added' }] },
};
const ROW7 = {
  id: 7,
  role: null,
  step: null,
  type: 'gate',
  started_at: '2026-03-01T10:07:00.000Z',
  ended_at: null,
  status: null,
  input_tokens: null,
  output_tokens: null,
  cost: DASH,
  payload: null,
  payload_raw: '{',
};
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

test('clicking the chevron shows stored key order JSON and a second click hides it', () => {
  render(<EventLog events={[ROW4]} gaps={[]} approvals={[]} />);
  fireEvent.click(screen.getByTestId('run-detail.log.row.4'));
  expect(screen.queryByTestId('run-detail.log.row.4.payload')).toBeNull();
  click('run-detail.log.row.4.expand');
  expect(text('run-detail.log.row.4.payload')).toBe(JSON.stringify(ROW4.payload, null, 2));
  const painted = screen.getByTestId('run-detail.log.row.4.payload');
  const key = Array.from(painted.querySelectorAll('span')).find((node) => node.textContent === '"next"');
  const value = Array.from(painted.querySelectorAll('span')).find((node) => node.textContent === '"factory resume FE-123"');
  expect(key?.className).not.toBe(value?.className);
  expect(text('run-detail.log.row.4.started')).toBe('2026-03-01T10:04:00.000Z');
  expect(text('run-detail.log.row.4.ended')).toBe('2026-03-01T10:04:02.000Z');
  click('run-detail.log.row.4.expand');
  expect(screen.queryByTestId('run-detail.log.row.4.payload')).toBeNull();
});

test('two payload rows can stay open together', () => {
  render(<EventLog events={[ROW4, ROW6]} gaps={[]} approvals={[]} />);
  click('run-detail.log.row.4.expand');
  click('run-detail.log.row.6.expand');
  expect(text('run-detail.log.row.4.payload')).toBe(JSON.stringify(ROW4.payload, null, 2));
  expect(text('run-detail.log.row.6.payload')).toBe(JSON.stringify(ROW6.payload, null, 2));
});

test('usage and approvals rows have no expand control', () => {
  render(<EventLog events={[ROW5, ROW4]} gaps={[]} approvals={[APPROVAL]} />);
  expect(text('run-detail.log.row.5.type')).toBe('usage');
  expect(screen.queryByTestId('run-detail.log.row.5.expand')).toBeNull();
  expect(text('run-detail.log.row.approval.abc123.detail')).toBe('approvals row \u00b7 plan abc123 \u00b7 operator \u00b7 cli');
  expect(screen.queryByTestId('run-detail.log.row.approval.abc123.expand')).toBeNull();
});

test('a malformed payload shows the tag and the stored raw text', () => {
  render(<EventLog events={[ROW7, ROW6]} gaps={['events.7.payload']} approvals={[]} />);
  expect(text('run-detail.log.row.7.malformed')).toBe('malformed');
  expect(text('run-detail.log.row.7.detail')).toBe('events.7.payload');
  click('run-detail.log.row.7.expand');
  expect(text('run-detail.log.row.7.raw.bytes')).toBe('events.7.payload (raw) \u00b7 payload_json \u00b7 1 bytes');
  expect(text('run-detail.log.row.7.raw.invalid')).toBe('invalid JSON');
  expect(text('run-detail.log.row.7.raw.text')).toBe('{');
  expect(text('run-detail.log.row.7.raw.note')).toBe('shown as text, not parsed');
});

test('filters that match nothing show the empty state and clear filters brings every row back', () => {
  render(<EventLog events={[ROW4, ROW5, ROW6]} gaps={[]} approvals={[]} />);
  click('run-detail.log.role.router');
  expect(text('run-detail.log.empty')).toBe('No events match these filters.');
  expect(screen.queryByTestId('run-detail.log.row.4')).toBeNull();
  click('run-detail.log.clear');
  expect(eventRowIds()).toEqual(['6', '5', '4']);
  fireEvent.change(screen.getByTestId('run-detail.log.step'), { target: { value: 'review-1' } });
  fireEvent.change(screen.getByTestId('run-detail.log.type'), { target: { value: 'run_stop' } });
  expect(text('run-detail.log.empty')).toBe('No events match these filters.');
  click('run-detail.log.clear');
  expect(eventRowIds()).toEqual(['6', '5', '4']);
});
