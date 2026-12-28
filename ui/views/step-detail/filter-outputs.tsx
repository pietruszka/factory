import { Link } from 'react-router';

import { EditorLink } from '../../components/editor-link';
import { Panel } from '../../components/panel';
import { StatusBadge } from '../../components/status-badge';
import type { StepResponse } from '../../hooks/use-run-step';
import {
  filterCards, filterChip, filterCount, filterHead, filterLinks, filterReason, filterReasonKey,
  filterSep, filterSummary, filterTags, filterText, filterTone, outputsLink,
} from './step-detail.css';

type Filter = NonNullable<NonNullable<StepResponse['step']>['filter_outputs']>;
type Finding = Filter['findings'][number];

const DECISION_TONE = { keep: 'ok', low_confidence: 'amber', drop: 'neutral' } as const;
const DECISION_WORDS = { keep: 'keep', low_confidence: 'low confidence', drop: 'drop' } as const;

export function decisionCount(findings: readonly Finding[], decision: Finding['decision']): number {
  return findings.filter((finding) => finding.decision === decision).length;
}

export function FilterOutputs({ outputs, runId }: { outputs: Filter; runId: string }) {
  if (outputs.gap !== null) {
    return (
      <p className={filterHead} data-testid="step-detail.filter.gap">
        {outputs.gap === 'missing' ? 'no review_filter event' : 'review_filter payload is malformed'}
      </p>
    );
  }
  const { findings } = outputs;
  return (
    <>
      <div className={filterHead}>
        <p className={filterSummary}>
          <span data-testid="step-detail.filter.checked">{findings.length === 1 ? '1 finding checked' : `${String(findings.length)} findings checked`}</span>
          {(['keep', 'low_confidence', 'drop'] as const).map((decision) => (
            <span key={decision} className={filterCount}>
              <span className={filterSep} aria-hidden="true">·</span>
              <span className={filterTone} data-decision={decision} data-testid={`step-detail.filter.count.${decision}`}>
                {`${String(decisionCount(findings, decision))} ${DECISION_WORDS[decision]}`}
              </span>
            </span>
          ))}
        </p>
        <p className={filterLinks}>
          <Link className={outputsLink} to={`/runs/${runId}/steps/review-1`} data-testid="step-detail.filter.from">From review-1</Link>
          <Link className={outputsLink} to={`/runs/${runId}/review`} data-testid="step-detail.filter.final">{'Final review.md \u2192'}</Link>
        </p>
      </div>
      <ul className={filterCards}>
        {findings.map((finding, index) => {
          const id = `step-detail.filter.finding.${String(index + 1)}`;
          return (
            <Panel key={id} as="li" radius="table" pad="finding">
              <div className={filterTags}>
                <StatusBadge tone={DECISION_TONE[finding.decision]} size="log" dot={false} testId={`${id}.decision`}>{finding.decision}</StatusBadge>
                <StatusBadge tone={finding.severity === 'blocking' ? 'attention' : 'neutral'} size="log" dot={false} testId={`${id}.severity`}>{finding.severity}</StatusBadge>
                {finding.file === null ? null : (
                  <code className={filterChip} data-testid={`${id}.place`}>
                    <EditorLink root="worktree" path={finding.file} line={finding.line}>
                      {finding.line === null ? finding.file : `${finding.file}:${String(finding.line)}`}
                    </EditorLink>
                  </code>
                )}
              </div>
              <p className={filterText} data-decision={finding.decision} data-testid={`${id}.text`}>{finding.text}</p>
              <p className={filterReason}>
                <span className={filterReasonKey}>REASON</span>
                <span data-testid={`${id}.reason`}>{finding.reason}</span>
              </p>
            </Panel>
          );
        })}
      </ul>
    </>
  );
}
