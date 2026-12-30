import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { z } from 'zod';

import type { EventLogReadOnly } from '../event-log/open.js';
import { parseStepName } from '../event-log/step-id.js';
import { collectSecretValues, redactText } from '../redaction/redact.js';
import { isSlug } from '../run-folder/path.js';
import { promptStem } from '../run-folder/prompts.js';
import { folderOf, openStepArtifacts, parseAttempt } from '../run-folder/step-artifacts.js';
import { readText } from './read-text.js';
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
  empty_reason: 'missing' | null;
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

const redactions = (text: string): number => text.split('[REDACTED]').length - 1;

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

/** The prompt of each round of an explorer attempt, in order. The explorer writes no conversation log. */
function roundPrompts(folder: string, runId: string, stem: string, secrets: readonly string[]): ConversationRecord[] {
  const dir = `runs/${runId}/prompts`;
  let names: string[];
  try {
    names = readdirSync(join(folder, dir));
  } catch {
    return [];
  }
  const start = `${stem}-round-`;
  return names
    .flatMap((name) => {
      const round = name.startsWith(start) ? /^(\d+)\.md$/.exec(name.slice(start.length))?.[1] : undefined;
      return round === undefined ? [] : [{ round: Number(round), path: `${dir}/${name}` }];
    })
    .sort((left, right) => left.round - right.round)
    .flatMap(({ path }) => {
      const text = readText(join(folder, path));
      return text === undefined ? [] : [{ kind: 'prompt' as const, path, text: redactText(text, secrets), at: '' }];
    });
}

function load(options: ReadConversationOptions): Loaded;
/** Undefined when the log and the step are as `seen` last found them. The log is not read then. */
function load(options: ReadConversationOptions, seen: { stamp?: string }): Loaded | undefined;
function load(options: ReadConversationOptions, seen?: { stamp?: string }): Loaded | undefined {
  const { reader, env, runId, step, attempt } = options;
  const attemptNumber = parseAttempt(attempt);
  if (!isSlug(step) || attemptNumber === undefined) {
    return { page: { schema_version: 1, conversation: null }, fileMissing: true, partial: false, running: false, ended: false };
  }
  const run = reader.query('SELECT repo, ticket FROM runs WHERE run_id = ?', runId)[0];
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
  const secrets = collectSecretValues(env);
  if (parseStepName(step)?.kind === 'explore') {
    const records = folder === undefined ? [] : roundPrompts(folder, runId, stem, secrets);
    const missing = records.length === 0;
    return {
      page: {
        schema_version: 1,
        conversation: { stem, live: running, secrets: redactions(JSON.stringify(records)), empty_reason: missing ? 'missing' : null, prompt_path: promptPath, prompt_bytes: null, records },
      },
      fileMissing: missing,
      partial: false,
      running,
      ended,
    };
  }
  if (seen !== undefined && folder !== undefined) {
    // The log is append-only, so the same size is the same text.
    const size = statSync(join(folder, conversationFile), { throwIfNoEntry: false })?.size;
    const stamp = `${size} ${running} ${ended}`;
    if (stamp === seen.stamp) return undefined;
    seen.stamp = stamp;
  }
  let raw: string | undefined;
  if (folder !== undefined) {
    try {
      raw = readFileSync(join(folder, conversationFile), 'utf8');
    } catch {
      raw = undefined;
    }
  }
  const redacted = raw === undefined ? '' : redactText(raw, secrets);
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
        secrets: redactions(redacted),
        empty_reason: raw === undefined ? 'missing' : null,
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
export function pollConversation(state: { sent: number; stamp?: string }, options: ReadConversationOptions): ConversationTail {
  const loaded = load(options, state);
  if (loaded === undefined) return { frames: [], done: null };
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
