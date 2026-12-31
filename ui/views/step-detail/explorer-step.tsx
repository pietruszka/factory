import { useParams } from 'react-router';

import { isPhase } from '../../../src/event-log/schema';
import { EditorLink, EditorProvider } from '../../components/editor-link';
import { EmptyPanel, QueryGate } from '../../components/empty-state';
import { TabBar, TabButton } from '../../components/tab-bar';
import { useConversation } from '../../hooks/use-conversation';
import { useExplorer, type ExplorerBody } from '../../hooks/use-explorer';
import { useRunDetail, type DetailRun, type DetailStep } from '../../hooks/use-run-detail';
import { useServer } from '../../hooks/use-server';
import { attemptsOf, DASH } from '../../format';
import { ExplorerActions } from './explorer-actions';
import { ExplorerBanner } from './explorer-banner';
import { ExplorerCriteria } from './explorer-criteria';
import { ExplorerFiles } from './explorer-files';
import { ExplorerHeader, WhyExplored } from './explorer-header';
import { ExplorerRecording } from './explorer-recording';
import { ExplorerUsage, limitsLine } from './explorer-usage';
import { KeyValueRow, RailCard } from './rail-card';
import { RoundPrompts } from './round-prompts';
import { exploreMain, exploreTabs, kvList, layout, page, railLink, tabCount, tabMeta } from './step-detail.css';
import { StepCrumb } from './step-header';
import { StepRail } from './step-rail';
import { usePlayer } from './use-player';
import { useStepTab } from './use-step-tab';

/** What stands for the step row that a skipped explorer never got. */
function skippedRow(run: DetailRun, step: string): DetailStep {
  const at = run.marks.find((mark) => mark.type === 'explorer')?.started_at ?? null;
  return {
    step, attempt: 0, role: 'explorer', model: null, purpose: null, exit_reason: null, status: 'skipped', started_at: at, ended_at: null,
    usage: {
      cost: DASH, detail: 'no model calls', reported_usd: 0, estimated_usd: 0, input_tokens: 0, output_tokens: 0,
      cache_read_tokens: 0, cache_write_tokens: 0, reasoning_tokens: 0, context_used: null, context_window: null,
    },
  };
}

function Overview({ run, explorer }: { run: DetailRun; explorer: ExplorerBody }) {
  const player = usePlayer(explorer);
  return (
    <>
      <ExplorerUsage explorer={explorer} />
      <ExplorerRecording explorer={explorer} player={player} />
      <ExplorerCriteria explorer={explorer} />
      <ExplorerActions run={run} explorer={explorer} player={player} />
      <ExplorerFiles runId={run.run_id} explorer={explorer} />
    </>
  );
}

/** The step page of `explore-<n>`. It works without a step row, because a skipped explorer has none. */
export function ExplorerStep() {
  const { runId = '', step = '', attempt } = useParams();
  const { tab, setTab } = useStepTab(step);
  const runDetail = useRunDetail(runId);
  const run = runDetail.data?.run ?? null;
  const explorerQuery = useExplorer(runId, isPhase(run?.status ?? null));
  const explorer = explorerQuery.data?.explorer ?? null;
  const attempts = run === null ? [] : attemptsOf(run.steps, step);
  const unstarted = explorer?.state === 'skipped' && explorer.attempts.length === 0;
  const row = run === null ? undefined
    : attempt !== undefined ? attempts.find((item) => item.attempt === Number(attempt))
      : unstarted ? skippedRow(run, step) : attempts.at(-1);
  const conversation = useConversation(runId, step, row === undefined || row.attempt === 0 ? null : String(row.attempt), false, row?.status === 'running');
  // Read here: React Query re-renders only for fields that were read, and the gate below renders later than this.
  const roundPrompts = { isError: conversation.query.isError, data: conversation.query.data };
  const serverInfo = useServer();
  if (runDetail.data === undefined) return <QueryGate query={runDetail} what="run" testId="step-detail.error" />;
  if (run === null) return <p data-testid="step-detail.empty">run not found</p>;
  if (explorerQuery.data === undefined) return <QueryGate query={explorerQuery} what="explorer" testId="step-detail.error" />;
  if (row === undefined) return <p data-testid="step-detail.empty">step not found</p>;
  const prompts = row.attempt === 0
    ? { stem: step, live: false, secrets: 0, empty_reason: null, prompt_path: '', prompt_bytes: null, records: [] }
    : roundPrompts.data?.conversation ?? null;
  return (
    <QueryGate query={explorerQuery} what="explorer" testId="step-detail.error">
      {() => (
        <EditorProvider editor={serverInfo.data?.server.editor} run={run}>
          <div className={page}>
            <StepCrumb run={run} step={step} />
            <ExplorerHeader run={run} row={row} explorer={explorer} search={tab === 'overview' ? '' : `?tab=${tab}`} />
            <div className={layout}>
              <div className={exploreMain}>
                {explorer === null ? null : <WhyExplored explorer={explorer} />}
                {explorer === null ? null : <ExplorerBanner run={run} explorer={explorer} />}
                <div className={exploreTabs}><TabBar active={tab} trailing={unstarted ? null : <span className={tabMeta}>{tab === 'overview' ? <EditorLink root="run" path="explore/steps.json">{`runs/${run.run_id}/explore/steps.json`}</EditorLink> : `runs/${run.run_id}/prompts/`}</span>}>
                  <TabButton on={tab === 'overview'} testId="step-detail.tabs.overview" onClick={() => setTab('overview')}>Overview</TabButton>
                  <TabButton on={tab === 'conversation'} testId="step-detail.tabs.prompts" onClick={() => setTab('conversation')}>
                    Round prompts
                    {prompts === null ? null : <span className={tabCount} data-variant="neutral" data-testid="step-detail.tabs.prompts.count">{prompts.records.length}</span>}
                  </TabButton>
                </TabBar></div>
                {tab === 'conversation' ? row.attempt === 0 ? <RoundPrompts body={prompts} />
                  : <QueryGate query={roundPrompts} what="round prompts" testId="step-detail.explorer.prompts.error">{(data) => <RoundPrompts body={data.conversation} />}</QueryGate>
                  : explorer === null ? <EmptyPanel title="Nothing saved by the explorer" why="The run folder of this run is gone." testId="step-detail.explorer.empty" />
                    : <Overview run={run} explorer={explorer} />}
              </div>
              <StepRail run={run} row={row} step={step}>
                <RailCard title="Explorer config">
                  <div className={kvList}>
                    <KeyValueRow name="ui.url">{explorer?.url == null ? 'not saved' : <span className={railLink}>{explorer.url}</span>}</KeyValueRow>
                    <KeyValueRow name="limits">{limitsLine(explorer?.check ?? null)}</KeyValueRow>
                    <KeyValueRow name="read_only">true</KeyValueRow>
                  </div>
                </RailCard>
              </StepRail>
            </div>
          </div>
        </EditorProvider>
      )}
    </QueryGate>
  );
}
