import { useState } from 'react';
import { z } from 'zod';

import { nextScroll, runningLabel, type ScrollState } from './conversation-scroll';
import { convBanner, convMeta, filterRow, rowBlock } from './step-detail.css';

const cliLine = z.object({
  type: z.string(),
  subtype: z.string().optional(),
  is_error: z.boolean().optional(),
  call_id: z.string().optional(),
  message: z.object({
    content: z.array(z.object({ text: z.string().optional() })).optional(),
  }).optional(),
  tool_call: z.record(z.string(), z.unknown()).optional(),
});

const toolBody = z.object({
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
  empty_reason: 'missing' | 'expired' | null;
  prompt_path: string;
  prompt_bytes: number | null;
  records: readonly ConversationLine[];
}

type Filter = 'all' | 'agent' | 'tools' | 'errors';

type Row =
  | { key: 'system'; subtype: string }
  | { key: 'assistant'; text: string }
  | { key: 'tool'; name: string; callId: string; running: boolean; resultText: string | null; at: string }
  | { key: 'result'; error: boolean }
  | { key: 'error'; text: string }
  | { key: 'other'; type: string };

function assistantText(body: z.infer<typeof cliLine>): string {
  const parts = body.message?.content ?? [];
  let text = '';
  for (const part of parts) {
    if (part.text !== undefined) text += part.text;
  }
  return text;
}

function toolResult(value: unknown): string | null {
  const parsed = toolBody.safeParse(value);
  if (!parsed.success || parsed.data.result === undefined) return null;
  const success = parsed.data.result.success;
  if (success?.diff !== undefined) return `DIFF\n${success.diff}`;
  if (success?.content !== undefined) return success.content;
  return JSON.stringify(parsed.data.result);
}

function toolName(call: Record<string, unknown> | undefined): { name: string; resultText: string | null } {
  if (call === undefined) return { name: 'tool', resultText: null };
  for (const key of Object.keys(call)) {
    if (!key.endsWith('ToolCall')) continue;
    return { name: key, resultText: toolResult(call[key]) };
  }
  return { name: 'tool', resultText: null };
}

function addTool(rows: Row[], body: z.infer<typeof cliLine>, at: string): void {
  const callId = body.call_id ?? '';
  const named = toolName(body.tool_call);
  const completed = body.subtype === 'completed';
  const existing = rows.findIndex((row) => row.key === 'tool' && row.callId === callId && callId !== '');
  if (existing >= 0) {
    const current = rows[existing];
    if (current?.key === 'tool') {
      rows[existing] = {
        ...current,
        name: named.name,
        running: completed ? false : current.running,
        resultText: named.resultText ?? current.resultText,
      };
    }
    return;
  }
  rows.push({
    key: 'tool',
    name: named.name,
    callId,
    running: !completed,
    resultText: completed ? named.resultText : null,
    at,
  });
}

/** all is system, assistant, tool and result. The prompt excerpt is not a row. */
function rowsFrom(records: readonly ConversationLine[]): Row[] {
  const rows: Row[] = [];
  for (const record of records) {
    if (record.kind === 'stderr') {
      rows.push({ key: 'error', text: record.line ?? '' });
      continue;
    }
    if (record.kind !== 'stdout' || record.line === undefined) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(record.line);
    } catch {
      rows.push({ key: 'error', text: record.line });
      continue;
    }
    const body = cliLine.safeParse(parsed);
    if (!body.success) {
      rows.push({ key: 'error', text: record.line });
      continue;
    }
    if (body.data.type === 'system') rows.push({ key: 'system', subtype: body.data.subtype ?? '' });
    else if (body.data.type === 'assistant') rows.push({ key: 'assistant', text: assistantText(body.data) });
    else if (body.data.type === 'tool_call') addTool(rows, body.data, record.at ?? '');
    else if (body.data.type === 'result') rows.push({ key: 'result', error: body.data.is_error === true });
    else if (body.data.type === 'error') rows.push({ key: 'error', text: record.line });
    else rows.push({ key: 'other', type: body.data.type });
  }
  return rows;
}

function countsOf(rows: readonly Row[]): { all: number; agent: number; tools: number; errors: number } {
  const counts = { all: 0, agent: 0, tools: 0, errors: 0 };
  for (const row of rows) {
    if (row.key === 'system' || row.key === 'assistant' || row.key === 'tool' || row.key === 'result') counts.all += 1;
    if (row.key === 'assistant') counts.agent += 1;
    if (row.key === 'tool') counts.tools += 1;
    if (row.key === 'error' || (row.key === 'result' && row.error)) counts.errors += 1;
  }
  return counts;
}

function keep(row: Row, filter: Filter): boolean {
  if (filter === 'agent') return row.key === 'assistant';
  if (filter === 'tools') return row.key === 'tool';
  if (filter === 'errors') return row.key === 'error' || (row.key === 'result' && row.error);
  return row.key === 'system' || row.key === 'assistant' || row.key === 'tool' || row.key === 'result';
}

function streamCount(records: readonly ConversationLine[]): number {
  let count = 0;
  for (const record of records) {
    if (record.kind === 'stdout' || record.kind === 'stderr') count += 1;
  }
  return count;
}

function promptOf(records: readonly ConversationLine[]): { text: string; path: string } | undefined {
  for (const record of records) {
    if (record.kind === 'prompt' && record.text !== undefined && record.path !== undefined) {
      return { text: record.text.slice(0, 80), path: record.path };
    }
  }
  return undefined;
}

function folded<T>(rows: readonly T[], open: boolean): { rows: T[]; hidden: number } {
  if (open || rows.length <= 12) return { rows: [...rows], hidden: 0 };
  return { rows: [...rows.slice(0, 4), ...rows.slice(rows.length - 4)], hidden: rows.length - 8 };
}

function byteLabel(bytes: number): string {
  return `${bytes} B`;
}

export function ConversationView(props: {
  body: ConversationBodyView | null;
  loading: boolean;
  running: boolean;
  exitReason: string | null;
  runStatus: string | null;
  nextCommand: string | null;
  onOverview: () => void;
  scroll: ScrollState;
  onScroll: (next: ScrollState) => void;
  nowMs?: number;
}) {
  const [filter, setFilter] = useState<Filter>('all');
  const [toolsOpen, setToolsOpen] = useState(false);
  const [foldOpen, setFoldOpen] = useState(false);
  if (props.loading) return null;
  const body = props.body;
  if (body === null || body.empty_reason !== null) {
    return (
      <div>
        <p data-testid="step-detail.conversation.empty">No conversation log recorded for this step</p>
        <p data-testid="step-detail.conversation.empty.why">This run predates capture, or factory clean removed the log.</p>
        {body?.empty_reason === 'expired' ? (
          <p data-testid="step-detail.conversation.empty.expired">prompt expired 30 days after ended_at</p>
        ) : null}
        {body !== null && body.empty_reason === 'missing' && body.prompt_bytes !== null ? (
          <button type="button" data-testid="step-detail.conversation.empty.prompt" onClick={props.onOverview}>
            {`${body.prompt_path} · ${byteLabel(body.prompt_bytes)} → Overview`}
          </button>
        ) : null}
      </div>
    );
  }
  const rows = rowsFrom(body.records);
  const counts = countsOf(rows);
  const filtered = rows.filter((row) => keep(row, filter));
  const view = folded(filtered, foldOpen);
  const prompt = promptOf(body.records);
  const hasResult = rows.some((row) => row.key === 'result');
  const stopped = !hasResult && (props.exitReason === 'timeout' || props.exitReason === 'killed' || props.runStatus === 'needs_human');
  const variant = props.runStatus === 'needs_human' ? 'err' : 'warn';
  const nowMs = props.nowMs ?? Date.now();
  const firstSystem = view.rows.findIndex((row) => row.key === 'system');
  return (
    <div>
      <div className={convMeta}>
        {props.running ? <p data-testid="step-detail.conversation.live">live · streaming</p> : null}
        <p data-testid="step-detail.conversation.count">{`${streamCount(body.records)} events so far`}</p>
        {props.scroll.pinned ? null : <p data-testid="step-detail.conversation.paused">auto-scroll paused</p>}
        {props.scroll.pinned || props.scroll.pending === 0 ? null : (
          <button
            type="button"
            data-testid="step-detail.conversation.jump"
            onClick={() => props.onScroll(nextScroll(props.scroll, 'pin'))}
          >
            {`↓ Jump to latest · ${props.scroll.pending} new events`}
          </button>
        )}
      </div>
      <div className={filterRow}>
        <button type="button" data-testid="step-detail.conversation.filters.all" onClick={() => setFilter('all')}>{`all ${counts.all}`}</button>
        <button type="button" data-testid="step-detail.conversation.filters.agent" onClick={() => setFilter('agent')}>{`agent ${counts.agent}`}</button>
        <button type="button" data-testid="step-detail.conversation.filters.tools" onClick={() => setFilter('tools')}>{`tools ${counts.tools}`}</button>
        <button type="button" data-testid="step-detail.conversation.filters.errors" onClick={() => setFilter('errors')}>{`errors ${counts.errors}`}</button>
        <p data-testid="step-detail.conversation.secrets">{`[REDACTED] secrets: ${body.secrets}`}</p>
        <button type="button" data-testid="step-detail.conversation.expand" onClick={() => setToolsOpen(true)}>Expand all tools ↓</button>
      </div>
      {prompt === undefined ? null : (
        <p data-testid="step-detail.conversation.prompt">{`${prompt.text} ${prompt.path}`}</p>
      )}
      {view.rows.map((row, index) => {
        if (row.key === 'system') {
          return (
            <p
              key={`system-${index}`}
              className={rowBlock}
              data-testid={index === firstSystem ? 'step-detail.conversation.system' : undefined}
            >
              {`system ${row.subtype}`}
            </p>
          );
        }
        if (row.key === 'assistant') return <p key={`assistant-${index}`} className={rowBlock}>{row.text}</p>;
        if (row.key === 'tool') {
          const clock = Number.isFinite(Date.parse(row.at)) ? runningLabel(Date.parse(row.at), nowMs) : 'running';
          return (
            <div key={`tool-${row.callId}-${index}`} className={rowBlock}>
              <span data-testid={`step-detail.conversation.tool.${row.name}`}>{row.name}</span>
              {row.running ? <span>{` ${clock}`}</span> : null}
              {toolsOpen && row.resultText !== null ? (
                <span data-testid={`step-detail.conversation.tool.${row.name}.result`}>{row.resultText}</span>
              ) : null}
            </div>
          );
        }
        if (row.key === 'result') {
          return <p key={`result-${index}`} className={rowBlock} data-testid="step-detail.conversation.result">{row.error ? 'RESULT · ERROR' : 'RESULT · DONE'}</p>;
        }
        if (row.key === 'error') return <p key={`error-${index}`} className={rowBlock}>{row.text}</p>;
        return <p key={`other-${index}`} className={rowBlock}>{row.type}</p>;
      })}
      {view.hidden === 0 ? null : (
        <button type="button" data-testid="step-detail.conversation.more" onClick={() => setFoldOpen(true)}>
          {`${view.hidden} more events`}
        </button>
      )}
      {stopped ? (
        <div>
          <p className={convBanner} data-testid="step-detail.conversation.stopped" data-variant={variant}>STOPPED · END OF CAPTURED STREAM</p>
          <p data-testid="step-detail.conversation.stop-reason">{props.exitReason}</p>
          <p data-testid="step-detail.conversation.stop-log">
            {hasResult ? 'kept up to the stop' : 'kept up to the stop · no result event'}
          </p>
          {props.nextCommand === null ? null : <p data-testid="step-detail.conversation.next">{props.nextCommand}</p>}
        </div>
      ) : null}
    </div>
  );
}
