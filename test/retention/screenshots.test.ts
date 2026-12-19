import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import { DAY, MINUTE, retentionFixture } from '../support/retention.js';
import { cleanupStatusTest } from '../support/status.js';
import { eventsOf } from '../support/worktree-fixture.js';

afterEach(cleanupStatusTest);

const PNG_A = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

describe('screenshot retention', () => {
  test('retainArtifacts removes evidence/screenshots and lists the png', async () => {
    const fx = retentionFixture();
    const run = fx.seed({ runId: 'run_0001', ticket: 'FE-123', worktree: false, endedAgoMs: 30 * DAY + MINUTE });
    const dir = join(run.runFolder, 'evidence', 'screenshots', 'build');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, '01.png'), PNG_A);
    writeFileSync(join(dir, 'index.ndjson'), '{"n":"01","file":"01.png","bytes":68,"at":"1970-01-01T00:00:00.000Z"}\n');

    await fx.clean();

    expect(existsSync(join(dir, '01.png'))).toBe(false);
    expect(existsSync(join(dir, 'index.ndjson'))).toBe(false);
    expect(existsSync(join(run.runFolder, 'plan.md'))).toBe(true);
    const events = eventsOf(fx.reader, 'run_0001', 'retention_cleaned');
    expect(events).toHaveLength(1);
    const paths = events[0]?.payload?.paths;
    expect(paths).toContain('evidence/screenshots/build/01.png');
    expect(paths).toContain('evidence/screenshots/build/index.ndjson');
  });
});
