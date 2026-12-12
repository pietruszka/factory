import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import { openWriteScope, type GuardAttempt, type GuardOutcome } from '../../src/write-scope/guard.js';
import { cleanupRunStateTest } from '../support/run-state.js';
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
    expect(fixture.state.rows(EVENTS)).toEqual([
      {
        status: 'breach',
        payload_json: '{"changes":[{"path":"docs/x.md","kind":"modified"}],"restored":["docs/x.md"]}',
      },
    ]);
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

  test('work that throws leaves no write_scope event and throws the same error', () => {
    const fixture = writeScopeFixture();
    const error = new Error('worker failed');
    let thrown: unknown;
    try {
      guardFor(fixture).guard(attempt(fixture.worktree), () => {
        put(fixture, 'docs/x.md', AFTER);
        throw error;
      });
    } catch (caught) {
      thrown = caught;
    }

    expect(thrown).toBe(error);
    expect(readFileSync(join(fixture.worktree, 'docs/x.md'), 'utf8')).toBe(AFTER);
    expect(fixture.state.rows(EVENTS)).toEqual([]);
  });
});
