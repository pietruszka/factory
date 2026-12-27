import { Breadcrumb, MetaItem, PageHeader } from '../../components/page-header';
import { StatusBadge } from '../../components/status-badge';
import type { DetailRun, DetailStep } from '../../hooks/use-run-detail';
import { attemptsOf, DASH, fixLoopCount, purposeOf, runTicket, stepTone } from '../../format';
import { AttemptChips } from './attempt-chips';
import { loopChip, roleChip, stack } from './step-detail.css';
import type { StepTab } from './use-step-tab';

function fixStep(step: string): boolean {
  return step.startsWith('fix-') || step.startsWith('review-fix-') || step.startsWith('verify-fix-');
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

export function StepHeader({ run, row, tab }: {
  run: DetailRun;
  row: DetailStep;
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
        {row.exit_reason === null ? null : (
          <MetaItem label="exit_reason">
            <span>{row.exit_reason}</span>
          </MetaItem>
        )}
        <MetaItem label="phase">
          <span>{run.status ?? DASH}</span>
        </MetaItem>
      </PageHeader>
      <AttemptChips
        current={String(row.attempt)}
        chips={attemptsOf(run.steps, step).map((item) => ({
          attempt: item.attempt,
          label: attemptLabel(item),
          to: `/runs/${run.run_id}/steps/${step}/${item.attempt}${search}`,
        }))}
      />
    </header>
  );
}
