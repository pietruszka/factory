import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import { openRunFolder } from '../../src/run-folder/folder.js';
import { cleanupEventLogTest, errorFields, eventLogSandbox, thrownBy } from '../support/event-log.js';

afterEach(cleanupEventLogTest);

function modeOf(path: string): number {
  return statSync(path).mode & 0o777;
}

describe('openRunFolder', () => {
  test('openRunFolder path is runsRoot/example-frontend/FE-123 and creates nothing', () => {
    const sb = eventLogSandbox();

    const path = openRunFolder(sb.env, { repo: 'example-frontend', ticket: 'FE-123' }).path;

    expect(path).toBe(join(sb.home, 'runs', 'example-frontend', 'FE-123'));
    expect(existsSync(sb.home)).toBe(false);
    expect(readdirSync(sb.tmp)).toEqual([]);
  });

  test('openRunFolder refuses ticket ../x as run_folder_invalid', () => {
    const sb = eventLogSandbox();

    const error = errorFields(thrownBy(() => openRunFolder(sb.env, { repo: 'example-frontend', ticket: '../x' })));

    expect(error).toEqual({
      isFactoryError: true,
      code: 'run_folder_invalid',
      message: 'The ticket "../x" is not a valid name. Use letters, digits, ".", "_" or "-" only, and not "." or "..".',
      where: 'ticket',
      next: 'Pass a slug, not a path: for example example-frontend as the repo, FE-123 as the ticket and builder as the step.',
      exitCode: 2,
    });
  });

  test('create tightens an existing run folder to 0700 and 0600 and removes nothing', () => {
    const sb = eventLogSandbox();
    const folder = join(sb.home, 'runs', 'example-frontend', 'FE-123');
    const evidence = join(folder, 'evidence');
    const plan = join(folder, 'plan.md');
    const kept = join(folder, 'kept.txt');
    mkdirSync(evidence, { recursive: true });
    chmodSync(folder, 0o755);
    chmodSync(evidence, 0o755);
    writeFileSync(plan, 'keep\n');
    writeFileSync(kept, 'still here\n');
    chmodSync(plan, 0o644);
    chmodSync(kept, 0o644);

    openRunFolder(sb.env, { repo: 'example-frontend', ticket: 'FE-123' }).create();

    expect([
      modeOf(folder),
      modeOf(evidence),
      modeOf(join(folder, 'context')),
      modeOf(join(folder, 'evidence', 'gates')),
      modeOf(join(folder, 'prompts')),
      modeOf(join(folder, 'verify')),
    ]).toEqual([0o700, 0o700, 0o700, 0o700, 0o700, 0o700]);
    expect([modeOf(plan), modeOf(kept)]).toEqual([0o600, 0o600]);
    expect(readFileSync(plan, 'utf8')).toBe('keep\n');
    expect(readFileSync(kept, 'utf8')).toBe('still here\n');
  });

  test('a context pack round-trips criteria and protected globs through the handle', () => {
    const sb = eventLogSandbox();
    const folder = openRunFolder(sb.env, { repo: 'example-frontend', ticket: 'FE-123' });
    folder.create();

    folder.pack.write({
      fetched: {
        key: 'FE-123',
        summary: 'Example',
        description: 'Example description',
        acceptanceCriteria: '- First criterion\n- Second criterion',
        status: 'Open',
      },
      flow: 'A',
      tier: 'standard',
      baseCommit: 'abc1234',
      gates: { lint: 'npm run lint', typecheck: 'npm run typecheck', test: 'npm test' },
      gatesCwd: '.',
      protectedGlobs: ['README.md', 'src/secret.ts'],
      forbiddenGlobs: [],
    });

    expect(folder.pack.read()).toEqual({
      path: join(folder.path, 'context', 'pack.json'),
      criteria: [
        { ac: 1, text: 'First criterion' },
        { ac: 2, text: 'Second criterion' },
      ],
      protectedGlobs: ['README.md', 'src/secret.ts'],
    });
  });
});
