import { expect, test } from 'vitest';

import { packLane, type PackItem } from '../../ui/views/run-detail/pack-lane.js';

function item(fields: Partial<PackItem> & { id: string; left: number }): PackItem {
  return {
    barRight: fields.left + 2,
    labelWidth: 8,
    edge: false,
    ...fields,
  };
}

test('an empty lane stays one row', () => {
  expect(packLane([])).toEqual({ rows: 1, items: [] });
});

test('items that do not overlap share row 0', () => {
  const packed = packLane([
    item({ id: 'a', left: 0, barRight: 10, labelWidth: 4 }),
    item({ id: 'b', left: 20, barRight: 30, labelWidth: 4 }),
  ]);
  expect(packed.rows).toBe(1);
  expect(packed.items.map((row) => row.row)).toEqual([0, 0]);
});

test('a later caption that collides takes the next sub-row', () => {
  const packed = packLane([
    item({ id: 'lint', left: 40, barRight: 41, labelWidth: 10 }),
    item({ id: 'typecheck', left: 42, barRight: 43, labelWidth: 12 }),
  ]);
  expect(packed.items.map((row) => [row.id, row.row])).toEqual([
    ['lint', 0],
    ['typecheck', 1],
  ]);
  expect(packed.rows).toBe(2);
});

test('a later item reuses the first free sub-row', () => {
  const packed = packLane([
    item({ id: 'write_tests', left: 10, barRight: 12, labelWidth: 10 }),
    item({ id: 'build', left: 14, barRight: 16, labelWidth: 10 }),
    item({ id: 'fix-1', left: 30, barRight: 32, labelWidth: 8 }),
  ]);
  expect(packed.items.map((row) => [row.id, row.row])).toEqual([
    ['write_tests', 0],
    ['build', 1],
    ['fix-1', 0],
  ]);
});

test('a right-edge caption occupies space to the left of the bar', () => {
  const packed = packLane([
    item({ id: 'early', left: 60, barRight: 70, labelWidth: 4 }),
    item({ id: 'late', left: 80, barRight: 84, labelWidth: 16, edge: true }),
  ]);
  expect(packed.items.find((row) => row.id === 'late')?.row).toBe(1);
});

test('packed items stay in the caller order', () => {
  const packed = packLane([
    item({ id: 'second', left: 20, barRight: 22, labelWidth: 4 }),
    item({ id: 'first', left: 0, barRight: 2, labelWidth: 4 }),
  ]);
  expect(packed.items.map((row) => row.id)).toEqual(['second', 'first']);
});
