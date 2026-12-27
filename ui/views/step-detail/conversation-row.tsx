import type { ReactNode } from 'react';

import { errorLine } from '../../components/empty-state.css';
import { HighlightedText } from '../../components/highlighted-text';
import { localClock } from '../../format';
import { systemLine, type Row } from './conversation-rows';
import { runningLabel, toolSpan } from './conversation-scroll';
import {
  agentText,
  codeWell,
  convDot,
  convRow,
  convRowCard,
  convRowResult,
  convTime,
  dotErr,
  dotMuted,
  dotOk,
  dotText,
  dotWarn,
  labelMuted,
  resultBody,
  resultCard,
  resultCardErr,
  resultTitle,
  resultTitleErr,
  roleLabel,
  spinner,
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

type RowOf<K extends Row['key']> = Extract<Row, { key: K }>;

/** The dot, the body and the time that every line of the log has. */
export function RowShell({ at, dot, look, children }: { at: string; dot?: string; look?: string; children: ReactNode }) {
  return (
    <div className={look === undefined ? convRow : `${convRow} ${look}`}>
      <span className={dot === undefined ? convDot : `${convDot} ${dot}`} />
      {children}
      <time className={convTime}>{localClock(at)}</time>
    </div>
  );
}

function SystemRow({ row, first }: { row: RowOf<'system'>; first: boolean }) {
  return (
    <RowShell at={row.at} dot={dotMuted}>
      <div>
        <span className={labelMuted}>SYSTEM</span>
        <p className={systemDetail} data-testid={first ? 'step-detail.conversation.system' : undefined}>{systemLine(row)}</p>
      </div>
    </RowShell>
  );
}

function AssistantRow({ row }: { row: RowOf<'assistant'> }) {
  return (
    <RowShell at={row.at}>
      <div>
        <span className={roleLabel}>AGENT</span>
        <p className={agentText}>{row.text}</p>
      </div>
    </RowShell>
  );
}

function toolState(row: RowOf<'tool'>, stopped: boolean, nowMs: number): { label: string; tone: string } {
  if (row.running && stopped) return { label: 'killed at cap', tone: toolWarn };
  if (row.running) {
    const started = Date.parse(row.at);
    return { label: Number.isFinite(started) ? runningLabel(started, nowMs) : 'running', tone: toolRun };
  }
  const took = row.endedAt === null ? null : toolSpan(row.at, row.endedAt);
  return { label: took === null ? 'ok' : `ok · ${took}`, tone: toolOk };
}

function ToolRow({ row, shown, stopped, nowMs, onToggle }: {
  row: RowOf<'tool'>;
  shown: boolean;
  stopped: boolean;
  nowMs: number;
  onToggle: () => void;
}) {
  const testId = `step-detail.conversation.tool.${row.name}`;
  const state = toolState(row, stopped, nowMs);
  const result = row.resultText;
  const diff = result !== null && result.startsWith('DIFF\n');
  const open = shown && result !== null;
  const head = (
    <>
      {row.running && !stopped ? <span className={spinner} /> : <span className={open ? `${toolMark} ${toolMarkOpen}` : toolMark}>{result === null ? '' : shown ? '▾' : '▸'}</span>}
      <span className={toolName} data-testid={testId}>{row.name}</span>
      {row.arg === '' ? null : <span className={row.argPath ? toolPath : toolArg}>{row.arg}</span>}
      <span className={state.tone} data-testid={`${testId}.state`}>{state.label}</span>
    </>
  );
  return (
    <RowShell at={row.at} dot={row.running && stopped ? dotWarn : dotText} look={convRowCard}>
      <div className={open ? `${toolShell} ${toolShellOpen}` : toolShell}>
        {result === null ? (
          <div className={`${toolButton} ${toolPlain}`}>{head}</div>
        ) : (
          <button type="button" className={toolButton} onClick={onToggle}>{head}</button>
        )}
        {open ? (
          <div className={toolBody}>
            {diff ? <span className={labelMuted}>DIFF</span> : null}
            <pre className={codeWell} data-testid={`${testId}.result`}>{diff ? <HighlightedText lang="diff" source={result.slice(5)} /> : result}</pre>
          </div>
        ) : null}
      </div>
    </RowShell>
  );
}

function ResultRow({ row }: { row: RowOf<'result'> }) {
  return (
    <RowShell at={row.at} dot={row.error ? dotErr : dotOk} look={convRowResult}>
      <div className={row.error ? resultCardErr : resultCard}>
        <p className={row.error ? resultTitleErr : resultTitle} data-testid="step-detail.conversation.result">{row.error ? 'RESULT · ERROR' : 'RESULT · DONE'}</p>
        {row.text === '' ? null : <p className={resultBody}>{row.text}</p>}
      </div>
    </RowShell>
  );
}

function ErrorRow({ row }: { row: RowOf<'error'> }) {
  return <RowShell at={row.at} dot={dotErr}><p className={errorLine}>{row.text}</p></RowShell>;
}

function OtherRow({ row }: { row: RowOf<'other'> }) {
  return <RowShell at={row.at} dot={dotMuted}><p className={systemDetail}>{row.type}</p></RowShell>;
}

export function ConversationRow({ row, first, ...tool }: {
  row: Row;
  /** The first system line shown, the one that has a test id. */
  first: boolean;
  shown: boolean;
  stopped: boolean;
  nowMs: number;
  onToggle: () => void;
}) {
  if (row.key === 'system') return <SystemRow row={row} first={first} />;
  if (row.key === 'assistant') return <AssistantRow row={row} />;
  if (row.key === 'tool') return <ToolRow row={row} {...tool} />;
  if (row.key === 'result') return <ResultRow row={row} />;
  if (row.key === 'error') return <ErrorRow row={row} />;
  return <OtherRow row={row} />;
}
