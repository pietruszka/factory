const REVIEW_STEP = /^review-[1-9]\d*$/;

export function outputLayout(step: string): 'plan' | 'review' | 'build' {
  if (step === 'plan') return 'plan';
  if (REVIEW_STEP.test(step)) return 'review';
  return 'build';
}
