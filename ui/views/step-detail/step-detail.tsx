import { useParams } from 'react-router';

import { parseStepName } from '../../../src/event-log/step-id';
import { EditorProvider } from '../../components/editor-link';
import { QueryGate } from '../../components/empty-state';
import { TabBar, TabButton } from '../../components/tab-bar';
import { useConversation } from '../../hooks/use-conversation';
import { useRunDetail, type DetailStep } from '../../hooks/use-run-detail';
import { useRunStep } from '../../hooks/use-run-step';
import { useServer } from '../../hooks/use-server';
import { useScreenshots } from '../../hooks/use-screenshots';
import { attemptsOf } from '../../format';
import { ConversationTab, conversationCount, conversationNote } from './conversation-tab';
import { ExplorerStep } from './explorer-step';
import { MockupsTab, mockupsNote } from './mockups-tab';
import { ScreenshotsTab, screenshotsNote } from './screenshots-tab';
import { layout, main, page, tabCount, tabMeta } from './step-detail.css';
import { StepCrumb, StepHeader } from './step-header';
import { StepMain } from './step-main';
import { StepRail } from './step-rail';
import { useConversationScroll } from './use-conversation-scroll';
import { useStepTab } from './use-step-tab';
import { WhyItRan } from './why-ran';

export function StepDetail() {
  const { step = '' } = useParams();
  return parseStepName(step)?.kind === 'explore' ? <ExplorerStep /> : <WorkerStep />;
}

function WorkerStep() {
  const { runId = '', step = '', attempt } = useParams();
  const runDetail = useRunDetail(runId);
  const run = runDetail.data?.run ?? null;
  const attempts = run === null ? [] : attemptsOf(run.steps, step);
  const row = attempt === undefined ? attempts.at(-1) : attempts.find((item) => item.attempt === Number(attempt));
  const resolved = attempt ?? (row === undefined ? null : String(row.attempt));
  return <StepAttempt key={`${runId}/${step}/${resolved}`} runId={runId} step={step} resolved={resolved} runDetail={runDetail} row={row} />;
}

/** The page of one attempt. Its key drops the log's filter and pause when the run, step or attempt changes. */
function StepAttempt({ runId, step, resolved, runDetail, row }: {
  runId: string;
  step: string;
  resolved: string | null;
  runDetail: ReturnType<typeof useRunDetail>;
  row: DetailStep | undefined;
}) {
  const { tab, shot, setTab, viewShots, openShot, closeShot } = useStepTab(step);
  const run = runDetail.data?.run ?? null;
  const stepDetail = useRunStep(runId, step, resolved, run?.status ?? null);
  const conversation = useConversation(runId, step, resolved, tab === 'conversation');
  const screenshots = useScreenshots(runId, step, resolved, row?.status ?? null, row?.ended_at ?? null);
  const serverInfo = useServer();
  const [scroll, setScroll] = useConversationScroll(conversation.records.length);
  if (runDetail.data === undefined) return <QueryGate query={runDetail} what="run" testId="step-detail.error" />;
  if (run === null) return <p data-testid="step-detail.empty">run not found</p>;
  if (resolved === null) return <p data-testid="step-detail.empty">step not found</p>;
  if (stepDetail.data === undefined) return <QueryGate query={stepDetail} what="step" testId="step-detail.error" />;
  const files = stepDetail.data.step;
  if (row === undefined || files === null) return <p data-testid="step-detail.empty">step not found</p>;
  const eventCount = conversationCount(conversation);
  const shotBody = screenshots.data?.screenshots ?? null;
  const saved = shotBody === null || shotBody.state === 'empty' || shotBody.shots.length === 0 ? null : shotBody;
  const mockups = files.mockup_outputs;
  const tabNote = tab === 'mockups' ? mockupsNote(mockups) : tab === 'screenshots' ? screenshotsNote(shotBody) : tab === 'conversation' ? conversationNote(conversation, run.run_id) : null;
  return (
    <QueryGate query={stepDetail} what="step" testId="step-detail.error">
      {() => (
        <EditorProvider editor={serverInfo.data?.server.editor} run={run}>
          <div className={page}>
            <StepCrumb run={run} step={step} />
            <div className={layout}>
              <div className={main}>
                <StepHeader run={run} row={row} files={files} tab={tab} />
                <WhyItRan run={run} row={row} files={files} />
                <TabBar active={tab} trailing={tabNote === null ? null : <span className={tabMeta}>{tabNote}</span>}>
                  <TabButton on={tab === 'overview'} testId="step-detail.tabs.overview" onClick={() => setTab('overview')}>Overview</TabButton>
                  <TabButton on={tab === 'conversation'} testId="step-detail.tabs.conversation" onClick={() => setTab('conversation')}>
                    Conversation
                    {eventCount === null ? null : <span className={tabCount} data-testid="step-detail.tabs.conversation.count">{eventCount}</span>}
                  </TabButton>
                  {parseStepName(step)?.kind === 'build' ? (
                    <TabButton on={tab === 'screenshots'} testId="step-detail.tabs.screenshots" onClick={() => setTab('screenshots')}>
                      Screenshots
                      {saved === null ? null : <span className={tabCount} data-testid="step-detail.tabs.screenshots.count">{saved.shots.length}</span>}
                    </TabButton>
                  ) : null}
                  {mockups === null ? null : (
                    <TabButton on={tab === 'mockups'} testId="step-detail.tabs.mockups" onClick={() => setTab('mockups')}>
                      Mockups
                      {mockups.gap !== null ? null : <span className={tabCount} data-testid="step-detail.tabs.mockups.count">{mockups.pngs.length}</span>}
                    </TabButton>
                  )}
                </TabBar>
                {tab === 'overview' ? (
                  <StepMain run={run} row={row} files={files} strip={saved} onViewShots={viewShots} onOpenShot={openShot} />
                ) : tab === 'conversation' ? (
                  <ConversationTab
                    run={run}
                    row={row}
                    files={files}
                    conversation={conversation}
                    scroll={scroll}
                    onScroll={setScroll}
                    onOverview={() => setTab('overview')}
                  />
                ) : tab === 'mockups' ? (
                  mockups === null ? null : <MockupsTab runId={run.run_id} outputs={mockups} shot={shot} onOpen={openShot} onClose={closeShot} />
                ) : (
                  <ScreenshotsTab
                    run={run}
                    row={row}
                    files={files}
                    screenshots={screenshots}
                    conversation={conversation.query.data?.conversation ?? null}
                    shot={shot}
                    onConversation={() => setTab('conversation')}
                    onOpen={openShot}
                    onClose={closeShot}
                  />
                )}
              </div>
              <StepRail run={run} row={row} step={step} />
            </div>
          </div>
        </EditorProvider>
      )}
    </QueryGate>
  );
}
