import { afterEach, expect, test } from 'vitest';

import { DAY, retentionFixture } from '../support/retention.js';
import { cleanupStatusTest } from '../support/status.js';
import { git } from '../support/work-repo.js';

const ORIGIN = 'https://example.invalid/example-org/example-frontend.git';
const SLUG = 'example.invalid/example-org/example-frontend';

afterEach(cleanupStatusTest);

test('cleaning a due run deletes only that run\'s branch', async () => {
  const fx = retentionFixture();
  const older = fx.seed({ runId: 'run-1', ticket: 'FE-123', pr: { number: 1, mergedAgoMs: 8 * DAY } });
  fx.seed({ runId: 'run-2', ticket: 'FE-123', pr: { number: 2, mergedAgoMs: null }, worktree: false });
  git(fx.repo.path, 'remote', 'add', 'origin', ORIGIN);

  await fx.cleanCli();

  expect(fx.codeHost.calls.map((call) => ({ method: String(call.method), args: call.args }))).toEqual([
    { method: 'fetchPullRequest', args: { repo: SLUG, number: 1 } },
    {
      method: 'deleteBranch',
      args: { repo: SLUG, branch: 'factory/FE-123-run-1', remote: ORIGIN, worktree: older.worktree },
    },
  ]);
});
