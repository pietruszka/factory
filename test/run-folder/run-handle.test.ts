import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import { openRunFolder } from '../../src/run-folder/folder.js';
import { cleanupEventLogTest, errorFields, eventLogSandbox, thrownBy } from '../support/event-log.js';

afterEach(cleanupEventLogTest);

describe('RunFolder.run', () => {
  test('run(run_0001).path is runs/example-frontend/FE-123/runs/run_0001 and creates nothing', () => {
    const sb = eventLogSandbox();
    const folder = openRunFolder(sb.env, { repo: 'example-frontend', ticket: 'FE-123' });

    const scoped = folder.run('run_0001');

    expect(scoped.runId).toBe('run_0001');
    expect(scoped.path).toBe(join(sb.home, 'runs', 'example-frontend', 'FE-123', 'runs', 'run_0001'));
    expect(existsSync(scoped.path)).toBe(false);
    expect(existsSync(sb.home)).toBe(false);
    expect(readdirSync(sb.tmp)).toEqual([]);
  });

  test('run(../x) is refused as run_folder_invalid', () => {
    const sb = eventLogSandbox();
    const folder = openRunFolder(sb.env, { repo: 'example-frontend', ticket: 'FE-123' });

    const error = errorFields(thrownBy(() => folder.run('../x')));

    expect(error).toEqual({
      isFactoryError: true,
      code: 'run_folder_invalid',
      message: 'The runId "../x" is not a valid name. Use letters, digits, ".", "_" or "-" only, and not "." or "..".',
      where: 'runId',
      next: 'Pass a slug, not a path: for example example-frontend as the repo, FE-123 as the ticket and builder as the step.',
      exitCode: 2,
    });
  });
});
