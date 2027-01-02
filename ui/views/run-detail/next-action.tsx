import { Link } from 'react-router';

import { CopyButton } from '../../components/copy-button';
import { EditorLink } from '../../components/editor-link';
import type { DetailRun } from '../../hooks/use-run-detail';
import { exitReasonWords, variant } from '../../format';
import { mergedCount, runPrs } from '../../lib/prs';
import { PrLink } from './pr-link';
import { nextBox, nextCommand, nextCopy, nextLabel, nextLinks, nextNote, nextReason, nextRow, nextTitle, prLink } from './run-detail.css';

type Action = NonNullable<DetailRun['next_action']>;

interface Words {
  title: string;
  reason: string | null;
  /** Over the commands, one for each. The last one repeats. */
  labels: string[];
}

function stopWords(run: DetailRun, action: Action): Words {
  const exit = action.exit_code === null ? '' : ` (exit ${action.exit_code})`;
  const why = exitReasonWords(action.reason, false);
  const failed = action.gate === null ? null : `${action.gate.command} failed.`;
  return {
    title: `Stopped in ${action.phase} \u00b7 ${run.status ?? ''}${exit}`,
    reason: failed === null ? why : why === null ? failed : `${failed} Last step: ${why}.`,
    labels: [failed !== null && action.commands[0]?.startsWith('factory resume') === true ? 'Fix it in the worktree, then run' : 'Run next'],
  };
}

/** Factory learns of a merge only from `factory clean`, so without one the words do not say that the pull request is open. */
function passedWords(run: DetailRun): Words {
  const total = runPrs(run).length;
  const merged = mergedCount(run);
  if (total === 0) return { title: 'Passed', reason: null, labels: ['Record the result'] };
  if (merged === total) {
    return { title: total === 1 ? 'Passed \u00b7 PR merged' : `Passed \u00b7 all ${total} PRs merged`, reason: 'The work has landed.', labels: ['Record the result'] };
  }
  return {
    title: merged > 0 ? `Passed \u00b7 ${merged} of ${total} PRs merged` : `Passed \u00b7 ${total === 1 ? 'PR' : `${total} PRs`} created`,
    reason: 'Review and merge what is still open. This page shows a merge after the next factory clean.',
    labels: ['After your review, record the result'],
  };
}

function wordsOf(run: DetailRun, action: Action): Words {
  switch (action.kind) {
    case 'approval': return { title: 'Awaiting your approval', reason: 'The plan is ready to read.', labels: ['If the plan is right, run'] };
    case 'approved': return { title: 'Plan approved', reason: 'The build has not started.', labels: ['Start the build'] };
    case 'mockup': return { title: 'Awaiting your mockup approval', reason: 'A mockup version is ready to look at.', labels: ['If it is right, run', 'To ask for changes, run'] };
    case 'gone': return { title: `Process gone \u00b7 status still says ${run.status ?? ''}`, reason: 'The process of this run has ended.', labels: ['Check the run'] };
    case 'passed': return passedWords(run);
    default: return stopWords(run, action);
  }
}

function Links({ run, action, testId }: { run: DetailRun; action: Action; testId: string }) {
  const step = run.steps.at(-1);
  switch (action.kind) {
    case 'approval':
    case 'approved':
      return <Link className={prLink} to={`/runs/${run.run_id}/steps/plan`} data-testid={`${testId}.plan`}>plan.md</Link>;
    case 'mockup':
      return <Link className={prLink} to={`/runs/${run.run_id}/refinement`} data-testid={`${testId}.refinement`}>Refinement</Link>;
    case 'gone':
      return step === undefined ? null : <Link className={prLink} to={`/runs/${run.run_id}/steps/${step.step}/${step.attempt}?tab=conversation`} data-testid={`${testId}.log`}>{`Log of ${step.step}`}</Link>;
    case 'passed':
      return runPrs(run).map((pr) => <PrLink key={pr.number} pr={pr} testId={`${testId}.pr.${pr.number}`}>{`PR #${pr.number}`}</PrLink>);
    default:
      return action.gate === null ? null : <span data-testid={`${testId}.gate`}><EditorLink root="run" path={action.gate.log_path}>{action.gate.log_path}</EditorLink></span>;
  }
}

/** Why the run stopped or waits, and what to run next. Read only: a person runs it in a terminal. */
export function NextAction({ run }: { run: DetailRun }) {
  const action = run.next_action;
  if (action === null) return null;
  const { note } = action;
  const testId = `run-detail.next.${run.run_id}`;
  const { title, reason, labels } = wordsOf(run, action);
  const stopped = action.kind === 'stopped';
  const gone = run.worktree !== null && (run.worktree.removed || !run.worktree.exists);
  return (
    <aside className={nextBox} data-tone={action.kind === 'gone' ? 'amber' : variant(run.status)} data-testid={testId}>
      <div>
        <p className={nextTitle} data-testid={`${testId}.title`}>{title}</p>
        {reason === null ? null : <p className={nextReason} data-testid={`${testId}.reason`}>{reason}</p>}
        <p className={nextLinks}><Links run={run} action={action} testId={testId} /></p>
        {note === null ? null : <p className={nextNote} data-testid={`${testId}.note`}>{note}</p>}
        {stopped && gone ? <p className={nextNote} data-testid={`${testId}.removed`}>The worktree was removed, so this run cannot be resumed.</p> : null}
      </div>
      <div>
        {action.commands.map((command, index) => (
          <div key={command}>
            <p className={nextLabel}>{labels[index] ?? labels.at(-1)}</p>
            <div className={nextRow}>
              <code className={nextCommand} data-testid={`${testId}.command.${index + 1}`}>{command}</code>
              <CopyButton text={command} label="Copy" testId={`${testId}.copy.${index + 1}`} className={nextCopy} />
              {stopped && run.worktree !== null && !gone ? <CopyButton text={run.worktree.path} label="Copy worktree path" testId={`${testId}.copy-path`} /> : null}
            </div>
          </div>
        ))}
      </div>
    </aside>
  );
}
