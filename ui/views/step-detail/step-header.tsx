import { parseStepName, stepName } from '../../../src/event-log/step-id';
import { Breadcrumb, MetaItem, PageHeader } from '../../components/page-header';
import { StatusBadge } from '../../components/status-badge';
import type { DetailRun, DetailStep } from '../../hooks/use-run-detail';
import type { StepFiles } from '../../hooks/use-run-step';
import { attemptsOf, exitReasonWords, fixLoopCount, purposeOf, retriedStep, runTicket, stepTone } from '../../format';
import { AttemptChips } from './attempt-chips';
import { byCitationCheck } from './grill-outputs';
import { loopChip, roleChip, stack } from './step-detail.css';
import type { StepTab } from './use-step-tab';

function fixStep(step: string): boolean {
  const kind = parseStepName(step)?.kind;
  return kind === 'fix' || kind === 'review-fix' || kind === 'verify-fix';
}

function attemptLabel(row: DetailStep): string {
  return `attempt ${row.attempt} \u00b7 ${row.status}`;
}

export function StepCrumb({ run, step }: { run: DetailRun; step: string }) {
  const ticket = runTicket(run);
  return (
    <Breadcrumb items={[
      { label: 'Runs', to: '/runs' },
      { label: ticket, to: `/runs/${run.run_id}` },
      { label: step },
    ]} />
  );
}

/** What the attempts of a flow C step are, and why there is more than one. */
function attemptsAbout(steps: DetailRun['steps'], { step, attempt }: DetailStep, { grill_outputs: grill, mockup_outputs: mockup }: StepFiles): string | undefined {
  const id = parseStepName(step);
  if (mockup !== null && id !== undefined) {
    const drawing = stepName('mockup', id.round);
    return `attempts of ${step} only \u00b7 a fix drawing is its own step (${drawing} \u2192 ${stepName('mockup', id.round, id.redraw || 1)})`;
  }
  if (grill === null || attemptsOf(steps, step).length < 2) return undefined;
  const sentBack = grill.sent_back ? ` \u00b7 attempt ${attempt - 1} was sent back once${byCitationCheck(grill) ? ' by the citation check' : ''}` : '';
  return `attempts of ${step} only${sentBack}`;
}

/** Why the step failed. Nothing for a step that ended well. */
export function ExitWords({ run, row }: { run: DetailRun; row: DetailStep }) {
  const words = exitReasonWords(row.exit_reason, retriedStep(run.steps, row));
  return words === null ? null : <MetaItem label="why it failed"><span data-testid="step-detail.request.exit">{words}</span></MetaItem>;
}

export function StepHeader({ run, row, files, tab }: {
  run: DetailRun;
  row: DetailStep;
  files: StepFiles;
  tab: StepTab;
}) {
  const { step } = row;
  const search = tab === 'overview' ? '' : `?tab=${tab}`;
  const ticket = runTicket(run);
  const purpose = purposeOf(step, row.purpose);
  return (
    <header className={stack}>
      <PageHeader title={ticket} summary={purpose === step ? step : `${step} \u00b7 ${purpose}`}>
        <span className={roleChip} data-testid="step-detail.request.role">{row.role ?? ''}</span>
        <StatusBadge tone={stepTone(row.status)} size="detail" dot>{row.status}</StatusBadge>
        {fixStep(step) && run.fix_loops.count > 0
          ? <span className={loopChip}>{`fix loop ${fixLoopCount(run.fix_loops)}`}</span>
          : null}
        {row.model === null ? null : (
          <MetaItem label="model">
            <span>{row.model}</span>
          </MetaItem>
        )}
        <ExitWords run={run} row={row} />
      </PageHeader>
      <AttemptChips
        current={String(row.attempt)}
        about={attemptsAbout(run.steps, row, files)}
        chips={attemptsOf(run.steps, step).map((item) => ({
          attempt: item.attempt,
          label: attemptLabel(item),
          to: `/runs/${run.run_id}/steps/${step}/${item.attempt}${search}`,
        }))}
      />
    </header>
  );
}
