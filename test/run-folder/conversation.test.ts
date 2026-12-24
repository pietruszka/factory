import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import { openConversation } from '../../src/run-folder/conversation.js';
import { createRunFolder } from '../../src/run-folder/create.js';
import { eventLogSandbox } from '../support/event-log.js';
import { createFakeDeps } from '../support/fake-deps.js';
import { cleanupStatusTest, pointEnvAt } from '../support/status.js';

afterEach(() => {
  delete process.env.API_TOKEN;
  cleanupStatusTest();
});

const SECRET = 'supersecretvalue';
const TOKEN = 'sk-abcdefghij';

function home() {
  const sb = eventLogSandbox();
  pointEnvAt(sb);
  const env = { ...sb.env, API_TOKEN: SECRET };
  createRunFolder({ env, repo: 'example-frontend', ticket: 'FE-123' });
  const deps = createFakeDeps({ start: 0 });
  return { env, deps };
}

describe('conversation log', () => {
  test('a secret split across chunks is one redacted stdout line, mode 0600', () => {
    const { env, deps } = home();
    const log = openConversation({ env, repo: 'example-frontend', ticket: 'FE-123', runId: 'run-1', step: 'build', deps });

    log.tap.onChunk('stdout', `{"type":"assistant","text":"superse`);
    log.tap.onChunk('stdout', `cretvalue ${TOKEN}"}\n`);

    const text = readFileSync(log.path, 'utf8');
    const lines = text.trim().split('\n').map((line) => JSON.parse(line) as { kind: string; line?: string });
    expect(statSync(log.path).mode & 0o777).toBe(0o600);
    expect(text).toContain('[REDACTED]');
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain(TOKEN);
    expect(lines.filter((line) => line.kind === 'stdout')).toEqual([
      { kind: 'stdout', line: '{"type":"assistant","text":"[REDACTED] [REDACTED]"}', at: '1970-01-01T00:00:00.000Z' },
    ]);
  });

  test('attempt 2 writes runs/run-1/conversations/build-2.ndjson and leaves build.ndjson unchanged', () => {
    const { env, deps } = home();
    const first = openConversation({ env, repo: 'example-frontend', ticket: 'FE-123', runId: 'run-1', step: 'build', deps });
    first.tap.onChunk('stdout', 'one\n');
    const before = readFileSync(first.path);

    const second = openConversation({ env, repo: 'example-frontend', ticket: 'FE-123', runId: 'run-1', step: 'build-2', deps });
    second.tap.onChunk('stdout', 'two\n');

    expect(second.path.endsWith(join('runs', 'run-1', 'conversations', 'build-2.ndjson'))).toBe(true);
    expect(readFileSync(first.path)).toEqual(before);
    expect(readFileSync(second.path, 'utf8')).toContain('two');
    expect(readFileSync(second.path, 'utf8')).not.toContain('"line":"one"');
  });

  test('onClose flushes a tail with no newline and then the exit record', () => {
    const { env, deps } = home();
    const log = openConversation({ env, repo: 'example-frontend', ticket: 'FE-123', runId: 'run-1', step: 'build', deps });

    log.tap.onChunk('stdout', 'tail-without-newline');
    log.tap.onClose({ code: null, signal: 'SIGKILL', timedOut: false, stopped: 'killed' });

    const lines = readFileSync(log.path, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as unknown);
    expect(lines).toEqual([
      { kind: 'stdout', line: 'tail-without-newline', at: '1970-01-01T00:00:00.000Z' },
      { kind: 'exit', code: null, signal: 'SIGKILL', timed_out: false, stopped: 'killed', at: '1970-01-01T00:00:00.000Z' },
    ]);
  });
});
