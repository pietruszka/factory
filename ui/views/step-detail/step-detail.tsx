import { useEffect, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router';

import { QueryState } from '../../components/empty-state';
import { TabBar, tabClass } from '../../components/tab-bar';
import { useConversation } from '../../hooks/use-conversation';
import { useRunDetail, type DetailRun } from '../../hooks/use-run-detail';
import { useRunStep } from '../../hooks/use-run-step';
import { useScreenshotCounts, useScreenshots } from '../../hooks/use-screenshots';
import { ConversationView, conversationEventCount } from './conversation';
import { nextScroll, type ScrollState } from './conversation-scroll';
import { ScreenshotGallery, shotSize } from './screenshot-gallery';
import { ScreenshotViewer } from './screenshot-viewer';
import { layout, main, page, tabCount, tabMeta } from './step-detail.css';
import { StepCrumb, StepHeader } from './step-header';
import { StepMain } from './step-main';
import { StepRail } from './step-rail';
import { WhyItRan } from './why-ran';

function latestAttempt(steps: DetailRun['steps'], step: string): string | null {
  let best: number | null = null;
  for (const row of steps) {
    if (row.step !== step || row.attempt === null) continue;
    if (best === null || row.attempt > best) best = row.attempt;
  }
  return best === null ? null : String(best);
}

const SHOT_NAME = /^\d{2,}\.png$/;

function chosenTab(step: string | null, tab: string | null): 'overview' | 'conversation' | 'screenshots' {
  if (tab === 'conversation') return 'conversation';
  if (tab === 'screenshots' && step === 'build') return 'screenshots';
  return 'overview';
}

export function StepDetail() {
  const { runId = '', step = '', attempt = '' } = useParams();
  const id = runId === '' ? null : runId;
  const named = step === '' ? null : step;
  const [params, setSearchParams] = useSearchParams();
  const build = named === 'build';
  const tabName = chosenTab(named, params.get('tab'));
  useEffect(() => {
    if (build || params.get('tab') !== 'screenshots') return;
    const copy = new URLSearchParams(params);
    copy.delete('tab');
    copy.delete('shot');
    setSearchParams(copy, { replace: true });
  }, [build, params, setSearchParams]);
  function setTab(next: 'overview' | 'conversation' | 'screenshots'): void {
    const copy = new URLSearchParams(params);
    if (next === 'overview') copy.delete('tab');
    else copy.set('tab', next);
    copy.delete('shot');
    setSearchParams(copy);
  }
  function openShot(file: string): void {
    const copy = new URLSearchParams(params);
    copy.set('tab', 'screenshots');
    copy.set('shot', file);
    setSearchParams(copy);
  }
  function moveShot(file: string): void {
    const copy = new URLSearchParams(params);
    copy.set('shot', file);
    setSearchParams(copy);
  }
  function closeShot(): void {
    const copy = new URLSearchParams(params);
    copy.delete('shot');
    setSearchParams(copy);
  }
  const [scroll, setScroll] = useState<ScrollState>({ pinned: true, pending: 0 });
  const runDetail = useRunDetail(id);
  const run = runDetail.data?.run ?? null;
  const explicit = attempt === '' ? null : attempt;
  const resolved = explicit ?? (run === null || named === null ? null : latestAttempt(run.steps, named));
  const preview = run === null || named === null ? undefined : run.steps.find((item) => item.step === named && item.attempt === Number(resolved));
  const stepDetail = useRunStep(id, named, resolved, run?.status ?? null);
  const conversation = useConversation(id, named, resolved, tabName === 'conversation');
  const screenshots = useScreenshots(id, named, resolved, preview?.status ?? null, preview?.ended_at ?? null);
  const siblingCounts = useScreenshotCounts(
    id,
    named,
    run === null || named === null ? [] : run.steps.filter((item) => item.step === named),
    resolved,
    build && tabName === 'screenshots',
  );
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
  if (runDetail.isError && runDetail.data === undefined) return <QueryState error testId="step-detail.error">could not load run</QueryState>;
  if (runDetail.data === undefined) return <QueryState>Loading</QueryState>;
  if (run == null) return <p data-testid="step-detail.empty">run not found</p>;
  if (resolved === null || named === null) return <p data-testid="step-detail.empty">step not found</p>;
  if (stepDetail.isError && stepDetail.data === undefined) return <QueryState error testId="step-detail.error">could not load step</QueryState>;
  if (stepDetail.data === undefined) return <QueryState>Loading</QueryState>;
  const files = stepDetail.data.step;
  const row = run.steps.find((item) => item.step === named && item.attempt === Number(resolved));
  if (row === undefined || files === null) return <p data-testid="step-detail.empty">step not found</p>;
  const loaded = conversation.query.data?.conversation ?? null;
  const eventCount = loaded === null || loaded.empty_reason !== null ? null : conversationEventCount(conversation.records);
  const shotBody = screenshots.data?.screenshots ?? null;
  const shotCount = !build || shotBody === null || (shotBody.state !== 'ok' && shotBody.state !== 'running') || shotBody.shots.length === 0
    ? null
    : shotBody.shots.length;
  const shotBytes = shotBody === null ? 0 : shotBody.shots.reduce((sum, shot) => sum + shot.bytes, 0);
  const tabNote = tabName === 'screenshots'
    ? shotBody !== null && shotBody.state === 'running'
      ? `live \u00b7 ${shotBody.shots.length} captured so far`
      : shotCount === null || shotBody === null ? 'no screenshots' : `${shotBody.dir}/ \u00b7 ${shotCount} PNGs \u00b7 ${shotSize(shotBytes)} \u00b7 full-res`
    : tabName !== 'conversation' || loaded === null
      ? null
      : loaded.empty_reason !== null ? 'no conversation log' : `runs/${runId}/conversations/${loaded.stem}.ndjson`;
  const showStrip = build && shotBody !== null && shotCount !== null;
  const shotParam = params.get('shot');
  const openFile = build && tabName === 'screenshots' && shotParam !== null && SHOT_NAME.test(shotParam) ? shotParam : null;
  const chips = (run.steps)
    .filter((item) => item.step === named && item.attempt !== null)
    .slice()
    .sort((left, right) => (left.attempt ?? 0) - (right.attempt ?? 0))
    .map((item) => {
      const number = item.attempt ?? 0;
      const sibling = siblingCounts.find((item) => item.attempt === number)?.count ?? null;
      const count = String(number) === resolved
        ? (screenshots.data === undefined ? null : (shotBody?.shots.length ?? 0))
        : sibling;
      return { attempt: number, count };
    });
  return (
    <div className={page}>
      <StepCrumb run={run} step={named} />
      <div className={layout}>
        <div className={main}>
          <StepHeader run={run} row={row} step={named} attempt={resolved} />
          {files.filter_outputs === null ? null : <WhyItRan outputs={files.filter_outputs} run={run} />}
          <TabBar active={tabName} trailing={tabNote === null ? null : <span className={tabMeta}>{tabNote}</span>}>
            <button type="button" className={tabClass(tabName === 'overview')} aria-pressed={tabName === 'overview'} data-testid="step-detail.tabs.overview" onClick={() => setTab('overview')}>Overview</button>
            <button type="button" className={tabClass(tabName === 'conversation')} aria-pressed={tabName === 'conversation'} data-testid="step-detail.tabs.conversation" onClick={() => setTab('conversation')}>
              Conversation
              {eventCount === null ? null : <span className={tabCount} data-testid="step-detail.tabs.conversation.count">{eventCount}</span>}
            </button>
            {build ? (
              <button type="button" className={tabClass(tabName === 'screenshots')} aria-pressed={tabName === 'screenshots'} data-testid="step-detail.tabs.screenshots" onClick={() => setTab('screenshots')}>
                Screenshots
                {shotCount === null ? null : <span className={tabCount} data-testid="step-detail.tabs.screenshots.count">{shotCount}</span>}
              </button>
            ) : null}
          </TabBar>
          {tabName === 'overview' ? (
            <StepMain
              files={files}
              planSlice={run.flow !== 'F'}
              step={named}
              attempt={resolved}
              startedAt={row.started_at}
              runId={runId}
              strip={showStrip && shotBody !== null ? { dir: shotBody.dir, shots: shotBody.shots } : null}
              onViewShots={() => setTab('screenshots')}
              onOpenShot={openShot}
            />
          ) : tabName === 'conversation' ? (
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
          ) : (
            <>
              <ScreenshotGallery
                body={screenshots.data === undefined ? undefined : shotBody}
                failed={screenshots.isError && screenshots.data === undefined}
                runId={run.run_id ?? runId}
                attempt={resolved}
                chips={chips}
                startedAt={row.started_at}
                endedAt={row.ended_at}
                outputsState={files.outputs.state}
                exitReason={files.outputs.exit_reason ?? row.exit_reason}
                runStatus={run.status}
                conversation={loaded === null ? null : { stem: loaded.stem, linked: loaded.empty_reason === null }}
                onConversation={() => setTab('conversation')}
                onOpen={openShot}
              />
              {openFile !== null && shotBody !== null ? (
                <ScreenshotViewer
                  shots={shotBody.shots}
                  file={openFile}
                  attempt={resolved}
                  stem={shotBody.stem}
                  dir={shotBody.dir}
                  onClose={closeShot}
                  onMove={moveShot}
                />
              ) : null}
            </>
          )}
        </div>
        <StepRail run={run} row={row} step={named} />
      </div>
    </div>
  );
}
