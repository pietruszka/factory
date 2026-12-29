import { parseStepName } from '../../../src/event-log/step-id';

export function outputLayout(step: string): 'plan' | 'review' | 'filter' | 'grill' | 'mockup' | 'build' | 'tests' {
  const kind = parseStepName(step)?.kind;
  if (kind === 'write_tests') return 'tests';
  if (kind === 'plan' || kind === 'review' || kind === 'filter' || kind === 'grill' || kind === 'mockup') return kind;
  return 'build';
}
