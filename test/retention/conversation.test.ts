import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import { DAY, retentionFixture } from '../support/retention.js';
import { cleanupStatusTest } from '../support/status.js';
import { eventsOf } from '../support/worktree-fixture.js';

afterEach(cleanupStatusTest);

const LINE = '{"kind":"exit","code":0,"signal":null,"timed_out":false,"stopped":null,"at":"2026-01-01T00:00:00.000Z"}\n';

function seedLog(endedAgoMs: number): { folder: string; clean: () => Promise<unknown>; reader: ReturnType<typeof retentionFixture>['reader'] } {
  const fx = retentionFixture();
  const run = fx.seed({ runId: 'run-a', ticket: 'FE-201', worktree: false, endedAgoMs });
  mkdirSync(join(run.runFolder, 'conversations'), { recursive: true });
  writeFileSync(join(run.runFolder, 'conversations', 'build.ndjson'), LINE);
  return { folder: run.runFolder, clean: () => fx.clean(), reader: fx.reader };
}

describe('conversation retention', () => {
  test('a run ended 31 days ago loses conversations/build.ndjson and keeps report.md', async () => {
    const seeded = seedLog(31 * DAY);

    await seeded.clean();

    expect(existsSync(join(seeded.folder, 'conversations', 'build.ndjson'))).toBe(false);
    expect(existsSync(join(seeded.folder, 'report.md'))).toBe(true);
    const events = eventsOf(seeded.reader, 'run-a', 'retention_cleaned');
    expect(events).toHaveLength(1);
    const event = events[0];
    if (event === undefined || event.payload === null) throw new Error('retention event missing');
    const paths = event.payload.paths;
    expect(Array.isArray(paths) && paths.includes('conversations/build.ndjson')).toBe(true);
  });

  test('a run ended exactly 30 days ago still has the conversation file', async () => {
    const seeded = seedLog(30 * DAY);

    await seeded.clean();

    expect(existsSync(join(seeded.folder, 'conversations', 'build.ndjson'))).toBe(true);
    expect(existsSync(join(seeded.folder, 'report.md'))).toBe(true);
  });
});
