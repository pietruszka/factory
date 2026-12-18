import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { SQLOutputValue } from 'node:sqlite';

import { z } from 'zod';

import type { EventLogReadOnly } from '../event-log/open.js';
import { readPayload } from '../event-log/payloads.js';
import { FactoryError } from '../platform/errors.js';
import { collectSecretValues, redactText } from '../redaction/redact.js';
import { openRunFolder } from '../run-folder/folder.js';
import { isSlug } from '../run-folder/path.js';
import { promptStem } from '../run-folder/prompts.js';

const ATTEMPT = /^[1-9]\d*$/;
/** Inclusive, matching `promptGap` in `src/inspect/step.ts`. `factory clean` deletes only after a strict 30 days. */
const PROMPT_EXPIRE_MS = 30 * 24 * 60 * 60 * 1000;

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

function cell(value: SQLOutputValue | undefined): string | null {
  const parsed = z.string().min(1).safeParse(value);
  return parsed.success ? parsed.data : null;
}

function cleanedPaths(reader: EventLogReadOnly, runId: string): string[] {
  const rows = reader.query(
    `SELECT payload_json FROM events WHERE run_id = ? AND type = 'retention_cleaned' ORDER BY id`,
    runId,
  );
  const paths: string[] = [];
  for (const row of rows) {
    try {
      for (const path of readPayload(row, 'retention_cleaned').paths) paths.push(path);
    } catch {
      // A payload readPayload rejects is ignored, same as the step page.
    }
  }
  return paths;
}

/** Same rule as `promptGap`: a cleaned prompt path, or 30 days or more after the run ended. */
function promptExpired(endedAt: string | null, nowMs: number, paths: readonly string[], stem: string): boolean {
  if (paths.includes(`prompts/${stem}.md`)) return true;
  if (endedAt === null) return false;
  const age = nowMs - Date.parse(endedAt);
  return Number.isFinite(age) && age >= PROMPT_EXPIRE_MS;
}

function folderOf(env: NodeJS.ProcessEnv, repo: string | null, ticket: string | null): string | undefined {
  if (repo === null || ticket === null) return undefined;
  try {
    return openRunFolder(env, { repo, ticket }).path;
  } catch (error) {
    if (error instanceof FactoryError) return undefined;
    throw error;
  }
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
  const attemptNumber = Number(attempt);
  if (!isSlug(step) || !ATTEMPT.test(attempt) || !Number.isSafeInteger(attemptNumber)) {
    return { page: { schema_version: 1, conversation: null }, fileMissing: true, partial: false, running: false, ended: false };
  }
  const run = reader.query('SELECT repo, ticket, ended_at FROM runs WHERE run_id = ?', runId)[0];
  if (run === undefined) {
    return { page: { schema_version: 1, conversation: null }, fileMissing: true, partial: false, running: false, ended: false };
  }
  const stem = promptStem(step, attemptNumber);
  const promptPath = `prompts/${stem}.md`;
  const folder = folderOf(env, cell(run.repo), cell(run.ticket));
  const stepRow = reader.query(
    'SELECT status, ended_at FROM steps WHERE run_id = ? AND step = ? AND attempt = ?',
    runId,
    step,
    attemptNumber,
  )[0];
  const running = stepRow !== undefined && String(stepRow.status) === 'running';
  const ended = stepRow !== undefined && cell(stepRow.ended_at) !== null;
  let raw: string | undefined;
  if (folder !== undefined) {
    try {
      raw = readFileSync(join(folder, 'conversations', `${stem}.ndjson`), 'utf8');
    } catch {
      raw = undefined;
    }
  }
  const secrets = collectSecretValues(env);
  const redacted = raw === undefined ? '' : redactText(raw, secrets);
  const secretCount = redacted === '' ? 0 : redacted.split('[REDACTED]').length - 1;
  const expired = raw === undefined && promptExpired(cell(run.ended_at), nowMs, cleanedPaths(reader, runId), stem);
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
