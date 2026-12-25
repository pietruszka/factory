export const EMPTY_TOTALS = {
  cost: '\u2013',
  detail: null,
  reported_usd: 0,
  estimated_usd: 0,
  input_tokens: null,
  output_tokens: null,
  cache_read_tokens: null,
  cache_write_tokens: null,
  reasoning_tokens: null,
  context_used: null,
  context_window: null,
};

const passedRun = {
  run_id: 'run-1',
  ticket: 'FE-123',
  repo: 'example-frontend',
  flow: 'A',
  status: 'passed',
  tier: 'T1',
  base_commit: 'abc1234',
  config_hash: '0123456789abcdef',
  summary: null,
  started_at: '2026-12-01T00:00:00.000Z',
  ended_at: '2026-12-01T00:00:00.000Z',
  duration: '1m 0s',
  approval_wait: null,
  approval_from: null,
  approved_line: null,
  approval_ended_at: null,
  pr: null,
  fix_loops: { count: 0, cap: 2 },
  totals: EMPTY_TOTALS,
  steps: [],
  marks: [],
  approvals: [],
  gaps: [],
  processes: [],
  worktree: null,
  app_run: null,
};

export function runDetailBody(over: Partial<typeof passedRun> = {}) {
  return { schema_version: 1, run: { ...passedRun, ...over } };
}
