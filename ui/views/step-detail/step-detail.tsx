import { useEffect, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router';

import { TabBar, tabClass } from '../../components/tab-bar';
import { useConversation } from '../../hooks/use-conversation';
import { useRunDetail, type DetailRun } from '../../hooks/use-run-detail';
import { useRunStep } from '../../hooks/use-run-step';
import { ConversationView, conversationEventCount } from './conversation';
import { nextScroll, type ScrollState } from './conversation-scroll';
import { layout, main, page, tabCount, tabMeta } from './step-detail.css';
import { StepCrumb, StepHeader } from './step-header';
import { StepMain } from './step-main';
import { StepRail } from './step-rail';

function latestAttempt(steps: DetailRun['steps'], step: string): string | null {
  let best: number | null = null;
  for (const row of steps) {
    if (row.step !== step || row.attempt === null) continue;
    if (best === null || row.attempt > best) best = row.attempt;
  }
  return best === null ? null : String(best);
}

export function StepDetail() {
  const { runId = '', step = '', attempt = '' } = useParams();
  const id = runId === '' ? null : runId;
  const named = step === '' ? null : step;
  const [params, setSearchParams] = useSearchParams();
  const tabName = params.get('tab') === 'conversation' ? 'conversation' : 'overview';
  function setTab(next: 'overview' | 'conversation'): void {
    const copy = new URLSearchParams(params);
    if (next === 'conversation') copy.set('tab', 'conversation');
    else copy.delete('tab');
    setSearchParams(copy);
  }
  const [scroll, setScroll] = useState<ScrollState>({ pinned: true, pending: 0 });
  const runDetail = useRunDetail(id);
  const run = runDetail.data?.run ?? null;
  const explicit = attempt === '' ? null : attempt;
  const resolved = explicit ?? (run === null || named === null ? null : latestAttempt(run.steps, named));
  const stepDetail = useRunStep(id, named, resolved, run?.status ?? null);
  const conversation = useConversation(id, named, resolved, tabName === 'conversation');
  const seenRecords = useRef(0);
  const recordCount = conversation.records.length;
  useEffect(() => {
    const added = recordCount - seenRecords.current;
    seenRecords.current = recordCount;
    if (added <= 0) return;
    setScroll((current) => {
      let next = current;
      for (let index = 0; index < added; index += 1) next = nextScroll(next, 'append');
      return next;
    });
  }, [recordCount]);
  if (runDetail.isError && runDetail.data === undefined) return <p data-testid="step-detail.error">could not load run</p>;
  if (runDetail.data === undefined) return <p>Loading</p>;
  if (run == null) return <p data-testid="step-detail.empty">run not found</p>;
  if (resolved === null || named === null) return <p data-testid="step-detail.empty">step not found</p>;
  if (stepDetail.isError && stepDetail.data === undefined) return <p data-testid="step-detail.error">could not load step</p>;
  if (stepDetail.data === undefined) return <p>Loading</p>;
  const files = stepDetail.data.step;
  const row = run.steps.find((item) => item.step === named && item.attempt === Number(resolved));
  if (row === undefined || files === null) return <p data-testid="step-detail.empty">step not found</p>;
  const loaded = conversation.query.data?.conversation ?? null;
  const eventCount = loaded === null || loaded.empty_reason !== null ? null : conversationEventCount(conversation.records);
  const tabNote = tabName !== 'conversation' || loaded === null
    ? null
    : loaded.empty_reason !== null ? 'no conversation log' : `conversations/${loaded.stem}.ndjson`;
  return (
    <div className={page}>
      <StepCrumb run={run} step={named} />
      <div className={layout}>
        <div className={main}>
          <StepHeader run={run} row={row} step={named} attempt={resolved} />
          <TabBar active={tabName} trailing={tabNote === null ? null : <span className={tabMeta}>{tabNote}</span>}>
            <button type="button" className={tabClass(tabName === 'overview')} aria-pressed={tabName === 'overview'} data-testid="step-detail.tabs.overview" onClick={() => setTab('overview')}>Overview</button>
            <button type="button" className={tabClass(tabName === 'conversation')} aria-pressed={tabName === 'conversation'} data-testid="step-detail.tabs.conversation" onClick={() => setTab('conversation')}>
              Conversation
              {eventCount === null ? null : <span className={tabCount} data-testid="step-detail.tabs.conversation.count">{eventCount}</span>}
            </button>
          </TabBar>
          {tabName === 'overview' ? (
            <StepMain files={files} step={named} attempt={resolved} startedAt={row.started_at} runId={runId} />
          ) : (
            <ConversationView
              body={conversation.query.data?.conversation ?? null}
              loading={conversation.query.data === undefined}
              running={row.status === 'running'}
              exitReason={files.outputs.exit_reason ?? row.exit_reason}
              runStatus={run.status}
              nextCommand={files.outputs.next_command}
              onOverview={() => setTab('overview')}
              scroll={scroll}
              onScroll={setScroll}
            />
          )}
        </div>
        <StepRail run={run} row={row} step={named} />
      </div>
    </div>
  );
}
