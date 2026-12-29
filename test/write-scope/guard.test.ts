import { existsSync, lstatSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import { openWriteScope, type GuardAttempt, type GuardOutcome } from '../../src/write-scope/guard.js';
import { cleanupRunStateTest } from '../support/run-state.js';
import { git } from '../support/work-repo.js';
import { scopeConfig, writeScopeFixture, type WriteScopeFixture } from '../support/write-scope.js';

afterEach(cleanupRunStateTest);

const EVENTS = "SELECT status, payload_json FROM events WHERE run_id = 'run-1' AND type = 'write_scope'";
const BEFORE = 'before\n';
const AFTER = 'after\n';
const SOURCE = 'export const a = 1;\n';

function put(fixture: WriteScopeFixture, path: string, text: string): void {
  const full = join(fixture.worktree, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, text);
}

const recordOf = (fixture: WriteScopeFixture): string => join(fixture.state.runFolder, 'runs', 'run-1', 'write-scope.json');

function guardFor(fixture: WriteScopeFixture) {
  return openWriteScope(
    { context: fixture.state.context, runId: 'run-1' },
    { config: scopeConfig({ role_write_globs: { builder: ['src/**'] } }), tempDir: fixture.scratch },
  );
}

function attempt(cwd: string): GuardAttempt {
  return { role: 'builder', stepId: 'build', attempt: 1, cwd };
}

describe('one guard call checks a worker attempt', () => {
  test('a builder that writes docs/x.md outside src is a breach, the file is restored, and one write_scope event lists it', () => {
    const fixture = writeScopeFixture();
    put(fixture, 'docs/x.md', BEFORE);

    const outcome: GuardOutcome<void> = guardFor(fixture).guard(attempt(fixture.worktree), () => {
      put(fixture, 'docs/x.md', AFTER);
    });

    expect(outcome.breach).toBe(true);
    expect(readFileSync(join(fixture.worktree, 'docs/x.md'), 'utf8')).toBe(BEFORE);
    const [event] = fixture.state.rows(EVENTS);
    const payload = JSON.parse(String(event?.payload_json)) as { rejected_tree: string };
    expect(event?.status).toBe('breach');
    expect(payload).toEqual({ changes: [{ path: 'docs/x.md', kind: 'modified' }], restored: ['docs/x.md'], rejected_tree: expect.any(String) });
    // The text that was put back can still be read.
    expect(git(fixture.worktree, 'show', `${payload.rejected_tree}:docs/x.md`)).toBe(AFTER.trim());
    expect(existsSync(recordOf(fixture))).toBe(false);
  });

  test('a builder that changes only src/a.ts keeps the change and logs one ok write_scope event', () => {
    const fixture = writeScopeFixture();

    const outcome: GuardOutcome<void> = guardFor(fixture).guard(attempt(fixture.worktree), () => {
      put(fixture, 'src/a.ts', SOURCE);
    });

    expect(outcome.breach).toBe(false);
    expect(readFileSync(join(fixture.worktree, 'src/a.ts'), 'utf8')).toBe(SOURCE);
    expect(fixture.state.rows(EVENTS)).toEqual([
      {
        status: 'ok',
        payload_json: '{"changes":[{"path":"src/a.ts","kind":"added"}],"restored":[]}',
      },
    ]);
  });

  test('work that throws after an allowed edit is checked and throws the same error', () => {
    const fixture = writeScopeFixture();
    const error = new Error('worker failed');

    expect(() =>
      guardFor(fixture).guard(attempt(fixture.worktree), () => {
        put(fixture, 'src/a.ts', SOURCE);
        throw error;
      }),
    ).toThrow(error);

    expect(readFileSync(join(fixture.worktree, 'src/a.ts'), 'utf8')).toBe(SOURCE);
    expect(fixture.state.rows(EVENTS)).toMatchObject([{ status: 'ok' }]);
    expect(existsSync(recordOf(fixture))).toBe(false);
  });

  test('work that throws or rejects after a forbidden edit is a breach and the file is restored', async () => {
    const fixture = writeScopeFixture();
    put(fixture, 'docs/x.md', BEFORE);
    const error = new Error('worker failed');
    const edit = (): never => {
      put(fixture, 'docs/x.md', AFTER);
      throw error;
    };

    expect(guardFor(fixture).guard(attempt(fixture.worktree), edit)).toEqual({ error, breach: true });
    expect(readFileSync(join(fixture.worktree, 'docs/x.md'), 'utf8')).toBe(BEFORE);

    expect(await guardFor(fixture).guard(attempt(fixture.worktree), () => Promise.resolve().then(edit))).toEqual({ error, breach: true });
    expect(readFileSync(join(fixture.worktree, 'docs/x.md'), 'utf8')).toBe(BEFORE);
  });

  test('a protected folder replaced by a link to outside is restored, and nothing outside is deleted', () => {
    const fixture = writeScopeFixture();
    put(fixture, 'docs/x.md', BEFORE);
    // The link has a folder where the worktree had the file.
    const outside = join(fixture.state.fx.sb.tmp, 'outside');
    mkdirSync(join(outside, 'x.md'), { recursive: true });
    writeFileSync(join(outside, 'x.md', 'keep.txt'), SOURCE);
    const scope = openWriteScope(
      { context: fixture.state.context, runId: 'run-1' },
      // `docs/**` does not match `docs` itself, so the link is an allowed change.
      { config: scopeConfig({ protected_globs: ['docs/**'] }), tempDir: fixture.scratch },
    );

    const outcome = scope.guard(attempt(fixture.worktree), () => {
      rmSync(join(fixture.worktree, 'docs'), { recursive: true });
      symlinkSync(outside, join(fixture.worktree, 'docs'));
    });

    expect(outcome.breach).toBe(true);
    expect(readFileSync(join(outside, 'x.md', 'keep.txt'), 'utf8')).toBe(SOURCE);
    expect(lstatSync(join(fixture.worktree, 'docs')).isDirectory()).toBe(true);
    expect(readFileSync(join(fixture.worktree, 'docs/x.md'), 'utf8')).toBe(BEFORE);
  });
});
