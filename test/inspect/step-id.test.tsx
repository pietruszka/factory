import { describe, expect, it } from 'vitest';

import { inPart, parseStepName, stepName } from '../../src/event-log/step-id';
import { purposeOf } from '../../ui/format';
import { outputLayout } from '../../ui/views/step-detail/output-layout';

describe('step names', () => {
  it.each([
    ['fix-3', 'build', 'Fix gate failure 3'],
    ['verify-fix-2', 'build', 'Fix verifier failure 2'],
    ['review-fix-1', 'build', 'Fix review findings 1'],
    ['write_repro', 'build', 'Write the reproduction test'],
    ['grill', 'grill', 'Grill the ticket'],
    ['grill-v2', 'grill', 'Grill the ticket again for version 2'],
    ['mockup-v2', 'mockup', 'Draw mockup version 2'],
    ['mockup-v2-fix1', 'mockup', 'Fix overlaps 1 in mockup version 2'],
    ['filter-1', 'filter', 'Filter the review findings'],
    ['explore-1', 'build', 'Check the criteria in the running app'],
    ['my-step', 'build', 'my-step'],
    ['fix-0', 'build', 'fix-0'],
    ['grill-v1', 'build', 'grill-v1'],
    ['constructor', 'build', 'constructor'],
  ])('%s', (name, layout, purpose) => {
    expect(outputLayout(name)).toBe(layout);
    expect(purposeOf(name, null)).toBe(purpose);
  });

  it('builds the stored names and reads them back', () => {
    expect([stepName('grill'), stepName('mockup', 2, 1), stepName('verify-fix', 2), stepName('build')])
      .toEqual(['grill', 'mockup-v2-fix1', 'verify-fix-2', 'build']);
    expect(parseStepName('mockup-v2-fix1')).toEqual({ kind: 'mockup', role: 'planner', round: 2, redraw: 1 });
    expect(inPart('build', undefined)).toBe('build');
    expect(parseStepName(inPart('fix-1', { part: 12 }))).toEqual({ kind: 'fix', role: 'builder', round: 1, redraw: 0, part: 12 });
    for (const name of ['p0-build', 'p1-p2-build', 'p1-', 'p1-other']) expect(parseStepName(name)).toBeUndefined();
  });
});
