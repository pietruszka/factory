import { z } from 'zod';

import { hashEnds } from '../../format';

const cliLine = z.object({
  type: z.string(),
  subtype: z.string().optional(),
  is_error: z.boolean().optional(),
  call_id: z.string().optional(),
  session_id: z.string().optional(),
  model: z.string().optional(),
  cwd: z.string().optional(),
  result: z.string().optional(),
  message: z.object({
    content: z.array(z.object({ text: z.string().optional() })).optional(),
  }).optional(),
  tool_call: z.record(z.string(), z.unknown()).optional(),
});

const toolBodySchema = z.object({
  args: z.object({
    path: z.string().optional(),
    command: z.string().optional(),
    pattern: z.string().optional(),
  }).optional(),
  result: z.object({
    success: z.object({
      content: z.string().optional(),
      diff: z.string().optional(),
    }).optional(),
  }).optional(),
});

export interface ConversationLine {
  kind: string;
  path?: string;
  text?: string;
  line?: string;
  at?: string;
}

export interface ConversationBodyView {
  secrets: number;
  empty_reason: 'missing' | null;
  prompt_path: string;
  prompt_bytes: number | null;
  records: readonly ConversationLine[];
}

export type Filter = 'all' | 'agent' | 'tools' | 'errors';

export type Row =
  | { key: 'system'; subtype: string; session: string; model: string; cwd: string; at: string }
  | { key: 'assistant'; text: string; at: string }
  | { key: 'tool'; name: string; arg: string; argPath: boolean; callId: string; running: boolean; resultText: string | null; at: string; endedAt: string | null }
  | { key: 'result'; error: boolean; text: string; at: string }
  | { key: 'error'; text: string; at: string }
  | { key: 'other'; type: string; at: string };

function assistantText(body: z.infer<typeof cliLine>): string {
  const parts = body.message?.content ?? [];
  let text = '';
  for (const part of parts) {
    if (part.text !== undefined) text += part.text;
  }
  return text;
}

function toolResult(value: unknown): string | null {
  const parsed = toolBodySchema.safeParse(value);
  if (!parsed.success || parsed.data.result === undefined) return null;
  const success = parsed.data.result.success;
  if (success?.diff !== undefined && success.diff.trim() !== '') return `DIFF\n${success.diff}`;
  if (success?.content !== undefined && success.content.trim() !== '') return success.content;
  return null;
}

function toolArgOf(value: unknown): { arg: string; argPath: boolean } {
  const parsed = toolBodySchema.safeParse(value);
  if (!parsed.success || parsed.data.args === undefined) return { arg: '', argPath: false };
  const { path, command, pattern } = parsed.data.args;
  if (command !== undefined) return { arg: command, argPath: false };
  if (pattern !== undefined && path !== undefined) return { arg: `${pattern} · ${path}`, argPath: true };
  if (pattern !== undefined) return { arg: pattern, argPath: true };
  return { arg: path ?? '', argPath: path !== undefined };
}

function toolParts(call: Record<string, unknown> | undefined): { name: string; arg: string; argPath: boolean; resultText: string | null } {
  if (call === undefined) return { name: 'tool', arg: '', argPath: false, resultText: null };
  for (const key of Object.keys(call)) {
    if (!key.endsWith('ToolCall')) continue;
    const arg = toolArgOf(call[key]);
    return { name: key, arg: arg.arg, argPath: arg.argPath, resultText: toolResult(call[key]) };
  }
  return { name: 'tool', arg: '', argPath: false, resultText: null };
}

function addTool(rows: Row[], body: z.infer<typeof cliLine>, at: string): void {
  const callId = body.call_id ?? '';
  const named = toolParts(body.tool_call);
  const completed = body.subtype === 'completed';
  const existing = rows.findIndex((row) => row.key === 'tool' && row.callId === callId && callId !== '');
  if (existing >= 0) {
    const current = rows[existing];
    if (current?.key === 'tool') {
      rows[existing] = {
        ...current,
        name: named.name,
        arg: named.arg === '' ? current.arg : named.arg,
        argPath: named.arg === '' ? current.argPath : named.argPath,
        running: completed ? false : current.running,
        resultText: named.resultText ?? current.resultText,
        endedAt: completed ? at : current.endedAt,
      };
    }
    return;
  }
  rows.push({
    key: 'tool',
    name: named.name,
    arg: named.arg,
    argPath: named.argPath,
    callId,
    running: !completed,
    resultText: completed ? named.resultText : null,
    at,
    endedAt: completed ? at : null,
  });
}

/** all is system, assistant, tool and result. The prompt excerpt is not a row. */
export function rowsFrom(records: readonly ConversationLine[]): Row[] {
  const rows: Row[] = [];
  for (const record of records) {
    const at = record.at ?? '';
    if (record.kind === 'stderr') {
      rows.push({ key: 'error', text: record.line ?? '', at });
      continue;
    }
    if (record.kind !== 'stdout' || record.line === undefined) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(record.line);
    } catch {
      rows.push({ key: 'error', text: record.line, at });
      continue;
    }
    const body = cliLine.safeParse(parsed);
    if (!body.success) {
      rows.push({ key: 'error', text: record.line, at });
      continue;
    }
    if (body.data.type === 'system') {
      rows.push({
        key: 'system',
        subtype: body.data.subtype ?? '',
        session: body.data.session_id ?? '',
        model: body.data.model ?? '',
        cwd: body.data.cwd ?? '',
        at,
      });
    } else if (body.data.type === 'assistant') rows.push({ key: 'assistant', text: assistantText(body.data), at });
    else if (body.data.type === 'tool_call') addTool(rows, body.data, at);
    else if (body.data.type === 'result') rows.push({ key: 'result', error: body.data.is_error === true, text: body.data.result ?? '', at });
    else if (body.data.type === 'error') rows.push({ key: 'error', text: record.line, at });
    else rows.push({ key: 'other', type: body.data.type, at });
  }
  return rows;
}

export function conversationEventCount(records: readonly ConversationLine[]): number {
  return countsOf(rowsFrom(records)).all;
}

export function countsOf(rows: readonly Row[]): { all: number; agent: number; tools: number; errors: number } {
  const counts = { all: 0, agent: 0, tools: 0, errors: 0 };
  for (const row of rows) {
    if (row.key === 'system' || row.key === 'assistant' || row.key === 'tool' || row.key === 'result') counts.all += 1;
    if (row.key === 'assistant') counts.agent += 1;
    if (row.key === 'tool') counts.tools += 1;
    if (row.key === 'error' || (row.key === 'result' && row.error)) counts.errors += 1;
  }
  return counts;
}

export function keep(row: Row, filter: Filter): boolean {
  if (filter === 'agent') return row.key === 'assistant';
  if (filter === 'tools') return row.key === 'tool';
  if (filter === 'errors') return row.key === 'error' || (row.key === 'result' && row.error);
  return row.key === 'system' || row.key === 'assistant' || row.key === 'tool' || row.key === 'result';
}

export function streamCount(records: readonly ConversationLine[]): number {
  let count = 0;
  for (const record of records) {
    if (record.kind === 'stdout' || record.kind === 'stderr') count += 1;
  }
  return count;
}

export function promptOf(records: readonly ConversationLine[]): { text: string; path: string; at: string } | undefined {
  for (const record of records) {
    if (record.kind === 'prompt' && record.text !== undefined && record.path !== undefined) {
      return { text: record.text, path: record.path, at: record.at ?? '' };
    }
  }
  return undefined;
}

/** Hides the middle of a long log. `settled` is how many rows the fold was placed for. Later rows go below it. */
export function folded<T>(rows: readonly T[], open: boolean, settled: number): { rows: T[]; hiddenRows: T[] } {
  if (open || settled <= 12) return { rows: [...rows], hiddenRows: [] };
  return {
    rows: [...rows.slice(0, 4), ...rows.slice(settled - 4)],
    hiddenRows: rows.slice(4, settled - 4),
  };
}

export function linesLabel(text: string): string {
  const trimmed = text.endsWith('\n') ? text.slice(0, -1) : text;
  if (trimmed === '') return '';
  const count = trimmed.split('\n').length;
  return count === 1 ? '1 line' : `${count} lines`;
}

export function excerpt(text: string): string {
  const lines = text.split('\n');
  if (lines.length <= 6) return text;
  return lines.slice(0, 6).join('\n');
}

export function systemLine(row: Extract<Row, { key: 'system' }>): string {
  const parts = [row.subtype];
  if (row.session !== '') parts.push(`session ${hashEnds(row.session)}`);
  if (row.model !== '') parts.push(row.model);
  if (row.cwd !== '') parts.push(`cwd ${row.cwd}`);
  return parts.filter((part) => part !== '').join(' · ');
}

export function foldSummaryOf(rows: readonly Row[]): string {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const label = row.key === 'tool' ? row.name : row.key === 'assistant' ? 'agent' : row.key;
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  const parts: string[] = [];
  for (const [label, count] of counts) parts.push(`${label} ×${count}`);
  return parts.join(' · ');
}

/** The id an open tool row is remembered by. A line with no call id falls back to its position. */
export function toolId(row: Extract<Row, { key: 'tool' }>, index: number): string {
  return row.callId === '' ? `i${index}` : row.callId;
}
