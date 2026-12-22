import { useEffect, useRef, useState } from 'react';
import { z } from 'zod';

import { Panel } from '../../components/panel';
import { TextButton } from '../../components/text-button';
import { localClock } from './clock';
import { nextScroll, runningLabel, toolSpan, type ScrollState } from './conversation-scroll';
import {
  agentText,
  bannerGrid,
  bannerKey,
  bannerNext,
  bannerTitle,
  codeWell,
  convBanner,
  convChip,
  convChipOn,
  convCount,
  convDot,
  convEnd,
  convMeta,
  convRow,
  convRowCard,
  convRowResult,
  convSecrets,
  convStack,
  convTime,
  convTrack,
  dotErr,
  dotMuted,
  dotOk,
  dotText,
  dotViolet,
  dotWarn,
  emptyMark,
  emptyPanel,
  emptyPrompt,
  emptyTitle,
  emptyWhy,
  errorLine,
  expandLink,
  filterRow,
  foldButton,
  foldRow,
  foldSummary,
  jumpPill,
  labelMuted,
  overviewLink,
  pausedBadge,
  promptHead,
  promptLabel,
  promptMeta,
  resultBody,
  resultCard,
  resultCardErr,
  resultTitle,
  resultTitleErr,
  roleLabel,
  spinner,
  streamDot,
  streamLive,
  systemDetail,
  toolArg,
  toolBody,
  toolButton,
  toolMark,
  toolMarkOpen,
  toolName,
  toolOk,
  toolPath,
  toolPlain,
  toolRun,
  toolShell,
  toolShellOpen,
  toolWarn,
} from './step-detail.css';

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
  empty_reason: 'missing' | 'expired' | null;
  prompt_path: string;
  prompt_bytes: number | null;
  records: readonly ConversationLine[];
}

type Filter = 'all' | 'agent' | 'tools' | 'errors';

type Row =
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
function rowsFrom(records: readonly ConversationLine[]): Row[] {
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

function promptOf(records: readonly ConversationLine[]): { text: string; path: string; at: string } | undefined {
  for (const record of records) {
    if (record.kind === 'prompt' && record.text !== undefined && record.path !== undefined) {
      return { text: record.text, path: record.path, at: record.at ?? '' };
    }
  }
  return undefined;
}

function folded<T>(rows: readonly T[], open: boolean): { rows: T[]; hiddenRows: T[] } {
  if (open || rows.length <= 12) return { rows: [...rows], hiddenRows: [] };
  return {
    rows: [...rows.slice(0, 4), ...rows.slice(rows.length - 4)],
    hiddenRows: rows.slice(4, rows.length - 4),
  };
}

function byteLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  const figure = kb >= 10 ? String(Math.round(kb)) : kb.toFixed(1);
  return `${figure} KB`;
}

function linesLabel(text: string): string {
  const trimmed = text.endsWith('\n') ? text.slice(0, -1) : text;
  if (trimmed === '') return '';
  const count = trimmed.split('\n').length;
  return count === 1 ? '1 line' : `${count} lines`;
}

function excerpt(text: string): string {
  const lines = text.split('\n');
  if (lines.length <= 6) return text;
  return lines.slice(0, 6).join('\n');
}

function shortId(value: string): string {
  if (value.length <= 16) return value;
  return `${value.slice(0, 8)}…${value.slice(-4)}`;
}

function systemLine(row: Extract<Row, { key: 'system' }>): string {
  const parts = [row.subtype];
  if (row.session !== '') parts.push(`session ${shortId(row.session)}`);
  if (row.model !== '') parts.push(row.model);
  if (row.cwd !== '') parts.push(`cwd ${row.cwd}`);
  return parts.filter((part) => part !== '').join(' · ');
}

function foldSummaryOf(rows: readonly Row[]): string {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const label = row.key === 'tool' ? row.name : row.key === 'assistant' ? 'agent' : row.key;
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  const parts: string[] = [];
  for (const [label, count] of counts) parts.push(`${label} ×${count}`);
  return parts.join(' · ');
}

function rowAt(row: Row): string {
  return row.at;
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
  const [openIds, setOpenIds] = useState<ReadonlySet<string>>(new Set());
  const [foldOpen, setFoldOpen] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!props.running) return;
    const onScroll = (): void => {
      const node = endRef.current;
      if (node === null || !props.scroll.pinned) return;
      const away = node.getBoundingClientRect().bottom - window.innerHeight;
      if (away > 120) props.onScroll(nextScroll(props.scroll, 'unpin'));
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [props]);
  useEffect(() => {
    if (!props.running || !props.scroll.pinned) return;
    endRef.current?.scrollIntoView({ block: 'nearest' });
  }, [props.running, props.scroll.pinned, props.body]);
  if (props.loading) return null;
  const body = props.body;
  if (body === null || body.empty_reason !== null) {
    return (
      <div className={emptyPanel}>
        <span className={emptyMark} aria-hidden="true">∅</span>
        <p className={emptyTitle} data-testid="step-detail.conversation.empty">No conversation log recorded for this step</p>
        <p className={emptyWhy} data-testid="step-detail.conversation.empty.why">The run predates conversation capture, or factory clean removed the log 30 days after ended_at.</p>
        {body?.empty_reason === 'expired' ? (
          <p className={emptyWhy} data-testid="step-detail.conversation.empty.expired">prompt expired 30 days after ended_at</p>
        ) : null}
        {body !== null && body.empty_reason === 'missing' && body.prompt_bytes !== null ? (
          <p className={emptyPrompt}>
            The prompt is still here:{' '}
            <TextButton testId="step-detail.conversation.empty.prompt" onClick={props.onOverview}>
              {`${body.prompt_path} · ${byteLabel(body.prompt_bytes)} → Overview`}
            </TextButton>
          </p>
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
  const head = view.hiddenRows.length === 0 ? view.rows : view.rows.slice(0, 4);
  const tail = view.hiddenRows.length === 0 ? [] : view.rows.slice(4);
  const promptBits = prompt === undefined ? [] : [prompt.path, body.prompt_bytes === null ? '' : byteLabel(body.prompt_bytes), linesLabel(prompt.text)].filter((part) => part !== '');

  function toggleTool(id: string): void {
    setOpenIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toolShown(id: string): boolean {
    return toolsOpen || openIds.has(id);
  }

  function paint(list: readonly Row[], offset: number) {
    return list.map((row, index) => renderRow(row, offset + index));
  }

  function renderRow(row: Row, index: number) {
    const time = <time className={convTime}>{localClock(rowAt(row))}</time>;
    if (row.key === 'system') {
      return (
        <div key={`system-${index}`} className={convRow}>
          <span className={`${convDot} ${dotMuted}`} />
          <div>
            <span className={labelMuted}>SYSTEM</span>
            <p className={systemDetail} data-testid={index === firstSystem ? 'step-detail.conversation.system' : undefined}>{systemLine(row)}</p>
          </div>
          {time}
        </div>
      );
    }
    if (row.key === 'assistant') {
      return (
        <div key={`assistant-${index}`} className={convRow}>
          <span className={convDot} />
          <div>
            <span className={roleLabel}>AGENT</span>
            <p className={agentText}>{row.text}</p>
          </div>
          {time}
        </div>
      );
    }
    if (row.key === 'tool') {
      const id = row.callId === '' ? `i${index}` : row.callId;
      const shown = toolShown(id);
      const took = row.endedAt === null ? null : toolSpan(row.at, row.endedAt);
      const state = row.running && stopped
        ? { label: 'killed at cap', tone: toolWarn }
        : row.running
          ? { label: Number.isFinite(Date.parse(row.at)) ? runningLabel(Date.parse(row.at), nowMs) : 'running', tone: toolRun }
          : { label: took === null ? 'ok' : `ok · ${took}`, tone: toolOk };
      const diff = row.resultText !== null && row.resultText.startsWith('DIFF\n');
      const live = row.running && !stopped;
      const expandable = row.resultText !== null;
      const open = shown && expandable;
      const head = (
        <>
          {live ? <span className={spinner} /> : <span className={open ? `${toolMark} ${toolMarkOpen}` : toolMark}>{expandable ? (shown ? '▾' : '▸') : ''}</span>}
          <span className={toolName} data-testid={`step-detail.conversation.tool.${row.name}`}>{row.name}</span>
          {row.arg === '' ? null : <span className={row.argPath ? toolPath : toolArg}>{row.arg}</span>}
          <span className={state.tone} data-testid={`step-detail.conversation.tool.${row.name}.state`}>{state.label}</span>
        </>
      );
      return (
        <div key={`tool-${id}-${index}`} className={`${convRow} ${convRowCard}`}>
          <span className={`${convDot} ${row.running && stopped ? dotWarn : dotText}`} />
          <div className={open ? `${toolShell} ${toolShellOpen}` : toolShell}>
            {expandable ? (
              <button type="button" className={toolButton} onClick={() => toggleTool(id)}>{head}</button>
            ) : (
              <div className={`${toolButton} ${toolPlain}`}>{head}</div>
            )}
            {shown && expandable && row.resultText !== null ? (
              <div className={toolBody}>
                {diff ? <span className={labelMuted}>DIFF</span> : null}
                <pre className={codeWell} data-testid={`step-detail.conversation.tool.${row.name}.result`}>{diff ? row.resultText.slice(5) : row.resultText}</pre>
              </div>
            ) : null}
          </div>
          {time}
        </div>
      );
    }
    if (row.key === 'result') {
      return (
        <div key={`result-${index}`} className={`${convRow} ${convRowResult}`}>
          <span className={`${convDot} ${row.error ? dotErr : dotOk}`} />
          <div className={row.error ? resultCardErr : resultCard}>
            <p className={row.error ? resultTitleErr : resultTitle} data-testid="step-detail.conversation.result">{row.error ? 'RESULT · ERROR' : 'RESULT · DONE'}</p>
            {row.text === '' ? null : <p className={resultBody}>{row.text}</p>}
          </div>
          {time}
        </div>
      );
    }
    if (row.key === 'error') {
      return (
        <div key={`error-${index}`} className={convRow}>
          <span className={`${convDot} ${dotErr}`} />
          <p className={errorLine}>{row.text}</p>
          {time}
        </div>
      );
    }
    return (
      <div key={`other-${index}`} className={convRow}>
        <span className={`${convDot} ${dotMuted}`} />
        <p className={systemDetail}>{row.type}</p>
        {time}
      </div>
    );
  }

  const showMeta = props.running || !props.scroll.pinned;
  return (
    <div className={convStack}>
      {showMeta ? (
        <div className={convMeta}>
          {props.running ? (
            <p className={streamLive} data-testid="step-detail.conversation.live"><span className={streamDot} />{'live · streaming'}</p>
          ) : null}
          {props.running ? <p className={convCount} data-testid="step-detail.conversation.count">{`${streamCount(body.records)} events so far`}</p> : null}
          {props.scroll.pinned ? null : <p className={pausedBadge} data-testid="step-detail.conversation.paused">auto-scroll paused</p>}
          {props.scroll.pinned || props.scroll.pending === 0 ? null : (
            <button
              type="button"
              className={jumpPill}
              data-testid="step-detail.conversation.jump"
              onClick={() => props.onScroll(nextScroll(props.scroll, 'pin'))}
            >
              {`↓ Jump to latest · ${props.scroll.pending} new events`}
            </button>
          )}
        </div>
      ) : null}
      <div className={filterRow}>
        <button type="button" className={filter === 'all' ? convChipOn : convChip} aria-pressed={filter === 'all'} data-testid="step-detail.conversation.filters.all" onClick={() => setFilter('all')}>{`all ${counts.all}`}</button>
        <button type="button" className={filter === 'agent' ? convChipOn : convChip} aria-pressed={filter === 'agent'} data-testid="step-detail.conversation.filters.agent" onClick={() => setFilter('agent')}>{`agent ${counts.agent}`}</button>
        <button type="button" className={filter === 'tools' ? convChipOn : convChip} aria-pressed={filter === 'tools'} data-testid="step-detail.conversation.filters.tools" onClick={() => setFilter('tools')}>{`tools ${counts.tools}`}</button>
        <button type="button" className={filter === 'errors' ? convChipOn : convChip} aria-pressed={filter === 'errors'} data-testid="step-detail.conversation.filters.errors" onClick={() => setFilter('errors')}>{`errors ${counts.errors}`}</button>
        <p className={convSecrets} data-testid="step-detail.conversation.secrets">{`[REDACTED] secrets: ${body.secrets}`}</p>
        <TextButton className={expandLink} testId="step-detail.conversation.expand" onClick={() => setToolsOpen(true)}>Expand all tools ↓</TextButton>
      </div>
      <Panel pad="conv">
        <div className={convTrack}>
          {prompt === undefined ? null : (
            <div className={convRow}>
              <span className={`${convDot} ${dotViolet}`} />
              <div>
                <div className={promptHead}>
                  <span className={promptLabel}>PROMPT</span>
                  <span className={promptMeta}>{promptBits.join(' · ')}</span>
                  <TextButton className={overviewLink} onClick={props.onOverview}>full prompt in Overview →</TextButton>
                </div>
                <pre className={codeWell} data-testid="step-detail.conversation.prompt">{excerpt(prompt.text)}</pre>
              </div>
              <time className={convTime}>{localClock(prompt.at)}</time>
            </div>
          )}
          {paint(head, 0)}
          {view.hiddenRows.length === 0 ? null : (
            <div className={`${convRow} ${convRowCard}`}>
              <span className={`${convDot} ${dotMuted}`} />
              <div className={foldRow}>
                <span className={toolMark}>▸</span>
                <button type="button" className={foldButton} data-testid="step-detail.conversation.more" onClick={() => setFoldOpen(true)}>
                  {`${view.hiddenRows.length} more events`}
                </button>
                <span className={foldSummary}>{foldSummaryOf(view.hiddenRows)}</span>
              </div>
              <time className={convTime}>{localClock(rowAt(view.hiddenRows[0] as Row))}</time>
            </div>
          )}
          {paint(tail, head.length)}
        </div>
        {stopped ? (
          <div className={convBanner} data-variant={variant}>
            <p className={bannerTitle} data-testid="step-detail.conversation.stopped" data-variant={variant}>STOPPED · END OF CAPTURED STREAM</p>
            <div className={bannerGrid}>
              <span className={bannerKey}>STOP REASON</span>
              <span data-testid="step-detail.conversation.stop-reason">{props.exitReason}</span>
              <span className={bannerKey}>LOG</span>
              <span data-testid="step-detail.conversation.stop-log">
                {hasResult ? 'kept up to the stop' : 'kept up to the stop · no result event'}
              </span>
              {props.nextCommand === null ? null : <span className={bannerKey}>NEXT COMMAND</span>}
              {props.nextCommand === null ? null : <span className={bannerNext} data-testid="step-detail.conversation.next">{props.nextCommand}</span>}
            </div>
          </div>
        ) : null}
        {!props.running && !stopped && hasResult ? <p className={convEnd}>{`end of conversation · ${counts.all} events`}</p> : null}
        <div ref={endRef} />
      </Panel>
    </div>
  );
}
