import { MetaItem, PageHeader } from '../../components/page-header';
import { StatusBadge } from '../../components/status-badge';
import type { ExplorerBody } from '../../hooks/use-explorer';
import type { DetailRun, DetailStep } from '../../hooks/use-run-detail';
import { attemptsOf, DASH, purposeOf, runTicket, stepTone } from '../../format';
import { AttemptChips } from './attempt-chips';
import { attempt, attempts, note, roleChip, stack } from './step-detail.css';
import { ExitWords } from './step-header';
import { WhyBox } from './why-ran';

type State = ExplorerBody['state'];

/** The badge of the last attempt. The step itself is `done` while the run waits after a limit or for a login. */
function badgeOf(row: DetailStep, state: State | undefined, runStatus: string): { tone: string; label: string } {
  if (state === 'limit') return { tone: 'amber', label: `${runStatus} \u00b7 limit reached` };
  if (state === 'login') return { tone: 'amber', label: `${runStatus} \u00b7 login` };
  if (state === 'failed') return { tone: 'attention', label: `${row.status} \u00b7 ${runStatus}` };
  return { tone: stepTone(row.status), label: row.status };
}

function aboutAttempts({ step, attempt: number }: DetailStep, explorer: ExplorerBody | null, runStatus: string, several: boolean): string | undefined {
  const check = explorer?.check;
  if (explorer?.state === 'limit' && check?.limit_hit != null) return `stopped at the explorer.${check.limit_hit} limit \u00b7 what was checked is saved`;
  if (explorer?.state === 'login') return 'paused for login \u00b7 partial progress saved';
  if (explorer?.state === 'failed') return `run stopped as ${runStatus} \u00b7 what was checked is saved`;
  if (!several) return undefined;
  return `attempts of ${step} only \u00b7 prompts in ${step}${number > 1 ? `-${number}` : ''}-round-<n>.md`;
}

export function ExplorerHeader({ run, row, explorer, search }: { run: DetailRun; row: DetailStep; explorer: ExplorerBody | null; search: string }) {
  const { step } = row;
  const all = attemptsOf(run.steps, step);
  const last = all.at(-1);
  const started = all.includes(row);
  const runStatus = run.status ?? DASH;
  const badge = badgeOf(row, row === last ? explorer?.state : undefined, runStatus);
  return (
    <header className={stack}>
      <PageHeader title={runTicket(run)} summary={`${step} \u00b7 ${purposeOf(step, row.purpose)}`}>
        <span className={roleChip} data-variant="accent" data-testid="step-detail.request.role">{row.role}</span>
        <StatusBadge tone={badge.tone} size="detail" dot testId="step-detail.explorer.status">{badge.label}</StatusBadge>
        <MetaItem label="model"><span>{row.model ?? DASH}</span></MetaItem>
        <ExitWords run={run} row={row} />
      </PageHeader>
      {started ? (
        <AttemptChips
          current={String(row.attempt)}
          tone={badge.tone === 'amber' || badge.tone === 'attention' ? badge.tone : undefined}
          about={aboutAttempts(row, explorer, runStatus, all.length > 1)}
          chips={all.map((item) => ({
            attempt: item.attempt,
            testId: `step-detail.explorer.attempt.${item.attempt}`,
            label: `attempt ${item.attempt} \u00b7 ${item === last && explorer?.state === 'login' ? 'paused' : item.status}`,
            to: `/runs/${run.run_id}/steps/${step}/${item.attempt}${search}`,
          }))}
        />
      ) : (
        <div className={attempts}><span className={attempt}>no attempts</span><span className={note}>skipped before the dev server or a browser started</span></div>
      )}
    </header>
  );
}

const WHY: Record<State, readonly [string, string]> = {
  running: ['The review approved the diff, and the run has a mockup or changed a file that matches ui.paths.', 'The explorer is checking the criteria in the running app now. Its verdicts are advisory.'],
  finished: ['The review approved the diff, and the run has a mockup or changed a file that matches ui.paths,', 'so Factory ran the read-only explorer before opening the draft PR. Its verdicts are advisory.'],
  limit: ['The review approved the diff, so Factory ran the read-only explorer in the running app.', 'It stopped early because it reached one of its limits.'],
  skipped: ['After the review approved, Factory checked whether the explorer has something to do.', 'It recorded the skip and went on to the draft PR.'],
  login: ['The explorer reached a sign-in page and asked for a login.', 'Factory paused the run, so that a person can sign in.'],
  failed: ['The review approved the diff, so Factory ran the explorer in the running app.', 'The run stopped before the explorer had a complete result. What each attempt saved is kept.'],
  outdated: ['The review approved an earlier diff, so Factory ran the explorer.', 'The code was reviewed again since then, and the explorer runs again after that review.'],
};

const SKIPPED_LATER = ['The review approved the diff, so Factory ran the explorer in the running app.', 'The run then went on without a complete result. What each attempt saved is kept.'] as const;

export function WhyExplored({ explorer: { state, attempts: tried } }: { explorer: ExplorerBody }) {
  const [first, second] = state === 'skipped' && tried.length > 0 ? SKIPPED_LATER : WHY[state];
  return <WhyBox>{first}<br />{second}</WhyBox>;
}
