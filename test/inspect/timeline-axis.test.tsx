import { expect, test } from 'vitest';

import { axisOf, place, visual } from '../../ui/views/run-detail/timeline-axis';

const START = Date.parse('2026-12-18T10:00:00.000Z');

function at(seconds: number): string {
  return new Date(START + seconds * 1000).toISOString();
}

const RUN = { started_at: at(0), ended_at: at(100), approval_from: null, approval_ended_at: null, steps: [], marks: [], approvals: [] };

test('a run with no wait and no tail places a bar by its share of the time', () => {
  const axis = axisOf(RUN, false);

  expect(axis.gapMs).toBeNull();
  expect(place(at(25), at(75), axis)).toEqual({ left: '25%', width: '50%' });
  expect(place(at(25), null, axis)).toEqual({ left: '25%', width: '75%' });
});

test('an approval wait takes 12 percent of the axis however long it is', () => {
  const axis = axisOf({ ...RUN, ended_at: at(3700), approval_from: at(50), approval_ended_at: at(3650) }, true);

  expect(visual(START + 50_000, axis)).toBeCloseTo(0.44);
  expect(visual(START + 3_650_000, axis)).toBeCloseTo(0.56);
  expect(visual(START + 3_700_000, axis)).toBeCloseTo(1);
});

test('a long tail with no events leaves the scale and keeps 18 percent for the gap', () => {
  const axis = axisOf({ ...RUN, ended_at: at(700), steps: [{ started_at: at(0), ended_at: at(60) }] }, false);

  expect(axis.gapMs).toBe(640_000);
  expect(visual(START + 60_000, axis)).toBeCloseTo(0.82);
});

test('a tail under ten times the work stays on the scale', () => {
  const axis = axisOf({ ...RUN, ended_at: at(600), steps: [{ started_at: at(0), ended_at: at(60) }] }, false);

  expect(axis.gapMs).toBeNull();
  expect(visual(START + 60_000, axis)).toBeCloseTo(0.1);
});
