import { appendFileSync, chmodSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

import type { Deps } from '../platform/deps.js';
import { collectSecretValues, redactText } from '../redaction/redact.js';
import type { StepTap } from '../worker-runtime/types.js';
import { DIR_MODE, FILE_MODE } from './files.js';
import { openRunFolder } from './folder.js';
import { assertSlug } from './path.js';

export interface OpenConversationOptions {
  env: NodeJS.ProcessEnv;
  repo: string;
  ticket: string;
  runId: string;
  /** Already `promptStem(stepId, attempt)`. */
  step: string;
  deps: Deps;
}

export interface ConversationLog {
  path: string;
  appendPrompt(text: string, promptPath: string): void;
  tap: StepTap;
}

interface LineRecord {
  kind: 'stdout' | 'stderr';
  line: string;
  at: string;
}

type LogRecord =
  | { kind: 'prompt'; path: string; text: string; at: string }
  | LineRecord
  | {
      kind: 'exit';
      code: number | null;
      signal: string | null;
      timed_out: boolean;
      stopped: 'killed' | 'timeout' | null;
      at: string;
    };

/**
 * Append-only `runs/<runId>/conversations/<step>.ndjson` (mode 0600). The directory is created on the first append.
 * Lines are redacted before they are written. The file is not rewritten later.
 */
export function openConversation(options: OpenConversationOptions): ConversationLog {
  const { env, repo, ticket, runId, step, deps } = options;
  assertSlug('step', step);
  const folder = openRunFolder(env, { repo, ticket });
  folder.require();
  const path = join(folder.run(runId).path, 'conversations', `${step}.ndjson`);
  const secrets = collectSecretValues(env);
  const pending = { stdout: '', stderr: '' };

  const stamp = (): string => deps.toIso(deps.now());

  const write = (record: LogRecord): void => {
    const dir = dirname(path);
    mkdirSync(dir, { recursive: true, mode: DIR_MODE });
    chmodSync(dir, DIR_MODE);
    appendFileSync(path, `${JSON.stringify(record)}\n`, { mode: FILE_MODE });
    chmodSync(path, FILE_MODE);
  };

  // shortcut: redactText runs on a whole line, so a secret split by a newline is not one match, upgrade if a CLI pretty-prints a secret across lines.
  const flush = (stream: 'stdout' | 'stderr', force: boolean): void => {
    const text = pending[stream];
    if (text === '') return;
    const parts = text.split('\n');
    const rest = parts.pop() ?? '';
    for (const line of parts) {
      const record: LineRecord = { kind: stream, line: redactText(line, secrets), at: stamp() };
      write(record);
    }
    if (!force) {
      pending[stream] = rest;
      return;
    }
    if (rest !== '') {
      const record: LineRecord = { kind: stream, line: redactText(rest, secrets), at: stamp() };
      write(record);
    }
    pending[stream] = '';
  };

  return {
    path,
    appendPrompt(text, promptPath) {
      write({ kind: 'prompt', path: promptPath, text: redactText(text, secrets), at: stamp() });
    },
    tap: {
      onChunk(stream, text) {
        pending[stream] += text;
        flush(stream, false);
      },
      onClose(close) {
        flush('stdout', true);
        flush('stderr', true);
        write({
          kind: 'exit',
          code: close.code,
          signal: close.signal,
          timed_out: close.timedOut,
          stopped: close.stopped,
          at: stamp(),
        });
      },
    },
  };
}
