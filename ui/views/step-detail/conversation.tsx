import { useState } from 'react';

import { EditorLink } from '../../components/editor-link';
import { EmptyPanel } from '../../components/empty-state';
import { FilterChip } from '../../components/filter-chip';
import { Panel } from '../../components/panel';
import { TextButton } from '../../components/text-button';
import { byteSize } from '../../format';
import { useToggleSet } from '../../lib/use-toggle-set';
import { ConversationRow, RowShell } from './conversation-row';
import {
  countsOf, excerpt, folded, foldSummaryOf, keep, linesLabel, promptOf, rowsFrom, streamCount, toolId,
  type ConversationBodyView, type Filter, type Row,
} from './conversation-rows';
import { nextScroll, type ScrollState } from './conversation-scroll';
import { StopBanner } from './stop-banner';
import {
  bannerNext,
  codeWell,
  convCount,
  convEnd,
  convMeta,
  convRowCard,
  convSecrets,
  convStack,
  convTrack,
  dotMuted,
  dotViolet,
  emptyPrompt,
  expandLink,
  filterRow,
  foldButton,
  foldRow,
  foldSummary,
  jumpPill,
  overviewLink,
  pausedBadge,
  promptHead,
  promptLabel,
  promptMeta,
  streamDot,
  streamLive,
  toolMark,
} from './step-detail.css';
import { useTailScroll } from './use-conversation-scroll';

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
  const [openIds, toggleTool] = useToggleSet<string>();
  const [foldOpen, setFoldOpen] = useState(false);
  const endRef = useTailScroll({ running: props.running, pinned: props.scroll.pinned, body: props.body, onScroll: props.onScroll });
  if (props.loading) return null;
  const body = props.body;
  if (body === null || body.empty_reason !== null) {
    return (
      <EmptyPanel
        title="No conversation log recorded for this step"
        why="The run predates conversation capture, or the log is not in the run folder."
        titleTestId="step-detail.conversation.empty"
        whyTestId="step-detail.conversation.empty.why"
      >
        {body !== null && body.empty_reason === 'missing' && body.prompt_bytes !== null ? (
          <p className={emptyPrompt}>
            The prompt is still here:{' '}
            <TextButton testId="step-detail.conversation.empty.prompt" onClick={props.onOverview}>
              {`${body.prompt_path} · ${byteSize(body.prompt_bytes)} → Overview`}
            </TextButton>
          </p>
        ) : null}
      </EmptyPanel>
    );
  }
  const rows = rowsFrom(body.records);
  const counts = countsOf(rows);
  const filtered = rows.filter((row) => keep(row, filter));
  // While paused, the fold stays where it was, so a new line does not move the rows being read.
  const pending = props.scroll.pending;
  const settled = pending === 0 ? filtered.length : rowsFrom(body.records.slice(0, -pending)).filter((row) => keep(row, filter)).length;
  const view = folded(filtered, foldOpen, settled);
  const prompt = promptOf(body.records);
  const hasResult = rows.some((row) => row.key === 'result');
  const stopped = !hasResult && (props.exitReason === 'timeout' || props.exitReason === 'killed' || props.runStatus === 'needs_human');
  const variant = props.runStatus === 'needs_human' ? 'err' : 'warn';
  const nowMs = props.nowMs ?? Date.now();
  const firstSystem = view.rows.findIndex((row) => row.key === 'system');
  const head = view.hiddenRows.length === 0 ? view.rows : view.rows.slice(0, 4);
  const tail = view.hiddenRows.length === 0 ? [] : view.rows.slice(4);
  const promptFacts = prompt === undefined ? [] : [body.prompt_bytes === null ? '' : byteSize(body.prompt_bytes), linesLabel(prompt.text)].filter((part) => part !== '');

  function paint(list: readonly Row[], offset: number) {
    return list.map((row, position) => {
      const index = offset + position;
      const id = row.key === 'tool' ? toolId(row, index) : '';
      return (
        <ConversationRow
          key={row.key === 'tool' ? `tool-${id}-${index}` : `${row.key}-${index}`}
          row={row}
          first={index === firstSystem}
          shown={toolsOpen || openIds.has(id)}
          stopped={stopped}
          nowMs={nowMs}
          onToggle={() => toggleTool(id)}
        />
      );
    });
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
        <FilterChip variant="conversation" pressed={filter === 'all'} testId="step-detail.conversation.filters.all" onClick={() => setFilter('all')}>{`all ${counts.all}`}</FilterChip>
        <FilterChip variant="conversation" pressed={filter === 'agent'} testId="step-detail.conversation.filters.agent" onClick={() => setFilter('agent')}>{`agent ${counts.agent}`}</FilterChip>
        <FilterChip variant="conversation" pressed={filter === 'tools'} testId="step-detail.conversation.filters.tools" onClick={() => setFilter('tools')}>{`tools ${counts.tools}`}</FilterChip>
        <FilterChip variant="conversation" pressed={filter === 'errors'} testId="step-detail.conversation.filters.errors" onClick={() => setFilter('errors')}>{`errors ${counts.errors}`}</FilterChip>
        <p className={convSecrets} data-testid="step-detail.conversation.secrets">{`[REDACTED] secrets: ${body.secrets}`}</p>
        <TextButton className={expandLink} testId="step-detail.conversation.expand" onClick={() => setToolsOpen(true)}>Expand all tools ↓</TextButton>
      </div>
      <Panel pad="conv">
        <div className={convTrack}>
          {prompt === undefined ? null : (
            <RowShell at={prompt.at} dot={dotViolet}>
              <div>
                <div className={promptHead}>
                  <span className={promptLabel}>PROMPT</span>
                  <span className={promptMeta} data-testid="step-detail.conversation.prompt.path">
                    <EditorLink root="run" path={prompt.path}>{prompt.path}</EditorLink>
                    {promptFacts.map((fact) => ` · ${fact}`)}
                  </span>
                  <TextButton className={overviewLink} onClick={props.onOverview}>full prompt in Overview →</TextButton>
                </div>
                <pre className={codeWell} data-testid="step-detail.conversation.prompt">{excerpt(prompt.text)}</pre>
              </div>
            </RowShell>
          )}
          {paint(head, 0)}
          {view.hiddenRows.length === 0 ? null : (
            <RowShell at={(view.hiddenRows[0] as Row).at} dot={dotMuted} look={convRowCard}>
              <div className={foldRow}>
                <span className={toolMark}>▸</span>
                <button type="button" className={foldButton} data-testid="step-detail.conversation.more" onClick={() => setFoldOpen(true)}>
                  {`${view.hiddenRows.length} more events`}
                </button>
                <span className={foldSummary}>{foldSummaryOf(view.hiddenRows)}</span>
              </div>
            </RowShell>
          )}
          {paint(tail, head.length)}
        </div>
        {stopped ? (
          <StopBanner
            look="conversation"
            tone={variant}
            title="STOPPED · END OF CAPTURED STREAM"
            testId="step-detail.conversation.stopped"
            rows={[
              { label: 'STOP REASON', value: <span data-testid="step-detail.conversation.stop-reason">{props.exitReason}</span> },
              {
                label: 'LOG',
                value: (
                  <span data-testid="step-detail.conversation.stop-log">
                    {hasResult ? 'kept up to the stop' : 'kept up to the stop · no result event'}
                  </span>
                ),
              },
              ...(props.nextCommand === null
                ? []
                : [{ label: 'NEXT COMMAND', value: <span className={bannerNext} data-testid="step-detail.conversation.next">{props.nextCommand}</span> }]),
            ]}
          />
        ) : null}
        {!props.running && !stopped && hasResult ? <p className={convEnd}>{`end of conversation · ${counts.all} events`}</p> : null}
        <div ref={endRef} />
      </Panel>
    </div>
  );
}
