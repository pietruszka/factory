import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { z } from 'zod';

import type { EventLogReadOnly } from '../event-log/open.js';
import { collectSecretValues, redactText } from '../redaction/redact.js';
import { isSlug } from '../run-folder/path.js';
import { promptStem } from '../run-folder/prompts.js';
import {
  cleanedHasPath,
  folderOf,
  inspectorAgedOut,
  openStepArtifacts,
  parseAttempt,
  retentionState,
  type RetentionState,
} from '../run-folder/step-artifacts.js';
import { textCell } from './sql-cells.js';

export const CONVERSATION_POLL_MS = 200;

const recordSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('prompt'), path: z.string(), text: z.string(), at: z.string() }),
  z.object({ kind: z.literal('stdout'), line: z.string(), at: z.string() }),
  z.object({ kind: z.literal('stderr'), line: z.string(), at: z.string() }),
  z.object({
    kind: z.literal('exit'),
    code: z.number().nullable(),
    signal: z.string().nullable(),
    timed_out: z.boolean(),
    stopped: z.enum(['timeout', 'killed']).nullable(),
    at: z.string(),
  }),
]);

type ConversationRecord = z.infer<typeof recordSchema>;

interface ConversationBody {
  stem: string;
  live: boolean;
  secrets: number;
  empty_reason: 'missing' | 'expired' | null;
  prompt_path: string;
  prompt_bytes: number | null;
  records: ConversationRecord[];
}

export interface ConversationPage {
  schema_version: 1;
  conversation: ConversationBody | null;
}

export interface ReadConversationOptions {
  reader: EventLogReadOnly;
  env: NodeJS.ProcessEnv;
  runId: string;
  step: string;
  attempt: string;
  nowMs: number;
}

interface Loaded {
  page: ConversationPage;
  /** The file is absent. A present empty file is not missing. */
  fileMissing: boolean;
  /** The last line has no newline yet. */
  partial: boolean;
  running: boolean;
  ended: boolean;
}

/** Same rule as `promptGap`: a cleaned prompt path, or 30 days or more after the run ended. */
function promptExpired(endedAt: string | null, nowMs: number, cleaned: RetentionState, stem: string): boolean {
  if (cleanedHasPath(cleaned, `prompts/${stem}.md`)) return true;
  return inspectorAgedOut(endedAt, nowMs);
}

interface CompleteLines {
  lines: string[];
  partial: boolean;
}

function completeLines(text: string): CompleteLines {
  if (text === '') return { lines: [], partial: false };
  const partial = !text.endsWith('\n');
  const parts = text.split('\n');
  parts.pop();
  const lines: string[] = [];
  for (const line of parts) {
    if (line !== '') lines.push(line);
  }
  return { lines, partial };
}

function recordsOf(text: string, secrets: readonly string[]): ConversationRecord[] {
  const { lines } = completeLines(redactText(text, secrets));
  const records: ConversationRecord[] = [];
  for (const line of lines) {
    try {
      const parsed: unknown = JSON.parse(line);
      const record = recordSchema.safeParse(parsed);
      if (record.success) {
        records.push(record.data);
        continue;
      }
    } catch {
      // The line is stored as itself.
    }
    records.push({ kind: 'stdout', line, at: '' });
  }
  return records;
}

function load(options: ReadConversationOptions): Loaded {
  const { reader, env, runId, step, attempt, nowMs } = options;
  const attemptNumber = parseAttempt(attempt);
  if (!isSlug(step) || attemptNumber === undefined) {
    return { page: { schema_version: 1, conversation: null }, fileMissing: true, partial: false, running: false, ended: false };
  }
  const run = reader.query('SELECT repo, ticket, ended_at FROM runs WHERE run_id = ?', runId)[0];
  if (run === undefined) {
    return { page: { schema_version: 1, conversation: null }, fileMissing: true, partial: false, running: false, ended: false };
  }
  const repo = textCell(run.repo);
  const ticket = textCell(run.ticket);
  const artifacts = repo !== null && ticket !== null
    ? openStepArtifacts({ env, repo, ticket, runId }, step, attemptNumber)
    : undefined;
  const stem = artifacts?.stem ?? promptStem(step, attemptNumber);
  const promptPath = artifacts?.prompt ?? `runs/${runId}/prompts/${stem}.md`;
  const conversationFile = artifacts?.conversation ?? `runs/${runId}/conversations/${stem}.ndjson`;
  const folder = folderOf(env, repo, ticket);
  const stepRow = reader.query(
    'SELECT status, ended_at FROM steps WHERE run_id = ? AND step = ? AND attempt = ?',
    runId,
    step,
    attemptNumber,
  )[0];
  const running = stepRow !== undefined && String(stepRow.status) === 'running';
  const ended = stepRow !== undefined && textCell(stepRow.ended_at) !== null;
  let raw: string | undefined;
  if (folder !== undefined) {
    try {
      raw = readFileSync(join(folder, conversationFile), 'utf8');
    } catch {
      raw = undefined;
    }
  }
  const secrets = collectSecretValues(env);
  const redacted = raw === undefined ? '' : redactText(raw, secrets);
  const secretCount = redacted === '' ? 0 : redacted.split('[REDACTED]').length - 1;
  const expired = raw === undefined && promptExpired(textCell(run.ended_at), nowMs, retentionState(reader, runId, nowMs), stem);
  let promptBytes: number | null = null;
  if (folder !== undefined) {
    try {
      promptBytes = statSync(join(folder, promptPath)).size;
    } catch {
      promptBytes = null;
    }
  }
  return {
    page: {
      schema_version: 1,
      conversation: {
        stem,
        live: running,
        secrets: secretCount,
        empty_reason: raw === undefined ? (expired ? 'expired' : 'missing') : null,
        prompt_path: promptPath,
        prompt_bytes: promptBytes,
        records: raw === undefined ? [] : recordsOf(raw, secrets),
      },
    },
    fileMissing: raw === undefined,
    partial: raw === undefined ? false : completeLines(redacted).partial,
    running,
    ended,
  };
}

/** One JSON body for the historical route. Reads only. */
export function readConversation(options: ReadConversationOptions): ConversationPage {
  return load(options).page;
}

export interface ConversationTail {
  frames: string[];
  done: { reason: 'complete' | 'empty' } | null;
}

/** New complete lines since `sent`, then `done` when the step has ended or the log will never appear. */
export function pollConversation(state: { sent: number }, options: ReadConversationOptions): ConversationTail {
  const loaded = load(options);
  const records = loaded.page.conversation?.records ?? [];
  const frames: string[] = [];
  for (let index = state.sent; index < records.length; index += 1) {
    const record = records[index];
    if (record !== undefined) frames.push(`event: record\ndata: ${JSON.stringify(record)}\n\n`);
  }
  state.sent = records.length;
  if (loaded.page.conversation === null || (loaded.fileMissing && !loaded.running)) {
    return { frames, done: { reason: 'empty' } };
  }
  if (loaded.ended && !loaded.partial) return { frames, done: { reason: 'complete' } };
  return { frames, done: null };
}
