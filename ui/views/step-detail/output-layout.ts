const GRILL_STEP = /^grill(-v[1-9]\d*)?$/;
const REVIEW_STEP = /^review-[1-9]\d*$/;

export function outputLayout(step: string): 'plan' | 'review' | 'filter' | 'grill' | 'build' | 'tests' {
  if (step === 'plan') return 'plan';
  if (step === 'write_tests') return 'tests';
  if (REVIEW_STEP.test(step)) return 'review';
  if (step === 'filter-1') return 'filter';
  if (GRILL_STEP.test(step)) return 'grill';
  return 'build';
}
