import { describe, expect, test } from 'vitest';

import { permissionRefusal } from '../../src/adapters/permission-refusal.js';

const PERMISSION_LINE = 'permission required: Edit plan.md was not run, as a headless run cannot ask for approval';
const REJECTED = 'Rejected: No one can approve this action in a non-interactive session, so it was not run. Do not retry it.';

describe('permissionRefusal', () => {
  test('returns the permission required line from stderr', () => {
    expect(permissionRefusal('', PERMISSION_LINE)).toBe(PERMISSION_LINE);
  });

  test('returns the non-interactive rejection sentence from a result that contains it', () => {
    expect(permissionRefusal(`note\n${REJECTED}\n`, '')).toBe(REJECTED);
  });

  test('returns undefined for normal output', () => {
    expect(permissionRefusal('{"type":"result","result":"Wrote plan.md"}', 'done')).toBeUndefined();
  });
});
