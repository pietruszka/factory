import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { compareWithMockup } from '../../src/verify/mockup-compare.js';
import type { Canary } from './suite.js';

const FIXTURES = join(import.meta.dirname, '..', 'fixtures', 'sandbox');

/**
 * The `todo-v2` UI difference of FR-24, on stored images: no browser and no model. Caught means the verifier fails the
 * screenshot against the approved mockup. `maxShare` replaces the limit, so a test can weaken the verifier.
 */
export function mockupCanary(maxShare?: number): Canary {
  return {
    name: 'todo-v2 differs from its mockup',
    run: async () => {
      const [mockup, screenshot] = ['mockup', 'screenshot'].map((name) => readFileSync(join(FIXTURES, `todo-v2-${name}.png`)));
      return !(await compareWithMockup(mockup!, screenshot!, undefined, maxShare)).ok;
    },
  };
}
