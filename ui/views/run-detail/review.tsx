import { useState } from 'react';
import { Link, Navigate } from 'react-router';

import { CopyButton } from '../../components/copy-button';
import { EditorLink } from '../../components/editor-link';
import { EmptyPanel } from '../../components/empty-state';
import { SafeMarkdown } from '../../components/markdown-safe';
import { Panel } from '../../components/panel';
import { RenderedRaw } from '../../components/segmented';
import { ViewerHeader } from '../../components/viewer-header';
import { useRun } from '../../hooks/use-run';
import type { DetailRun } from '../../hooks/use-run-detail';
import {
  reviewAside, reviewBad, reviewChip, reviewCopy, reviewDropped, reviewGood, reviewMono,
  reviewProse, reviewRaw, reviewTab, reviewWarn,
} from './run-detail.css';

type Review = NonNullable<DetailRun['review']>;

/** The line `review-draft.ts` ends `review.md` with. */
const FOOTER = 'Drafted by the factory. Not posted: nothing was sent to the pull request.';

/** The draft from `review.json`: the same sections as `review.md`, with each value in its own element. */
function Draft({ draft }: { draft: NonNullable<Review['draft']> }) {
  const listed = draft.findings.filter((finding) => finding.decision !== 'drop');
  const approve = draft.outcome === 'approve';
  return (
    <>
      <h1>{`Review draft: ${draft.url}`}</h1>
      <ul>
        <li>Ticket: <span className={reviewMono}>{draft.ticket}</span></li>
        <li>Head: <span className={reviewMono}>{draft.headSha}</span></li>
        <li>Suggested verdict: <span className={`${reviewMono} ${approve ? reviewGood : reviewWarn}`}>{approve ? 'approve' : 'request changes'}</span></li>
        {draft.problems.map((problem) => <li key={problem}>{`Overridden: ${problem}`}</li>)}
      </ul>
      <h2>Acceptance criteria</h2>
      <ul>
        {draft.criteria.map((criterion) => (
          <li key={criterion.ac}>
            {`ac-${String(criterion.ac)}: ${criterion.met ? 'met' : 'not met'} (`}
            {criterion.evidenceFound ? <code className={reviewChip}>{criterion.evidence}</code> : criterion.evidence}
            {`) ${criterion.text}`}
          </li>
        ))}
      </ul>
      <h2>Gates</h2>
      <ul>
        {draft.gates.map((gate) => (
          <li key={gate.gate}>
            {`${gate.gate}: `}
            <span className={gate.ok ? reviewGood : reviewBad}>{gate.ok ? 'passed' : 'failed'}</span>
            <span className={reviewAside}>{` (${gate.note})`}</span>
          </li>
        ))}
      </ul>
      <h2>Findings</h2>
      {listed.length === 0 ? <p>None.</p> : (
        <ul>
          {listed.map((finding, index) => (
            <li key={index}>
              {`[${finding.severity}] `}
              {finding.decision === 'low_confidence' ? <span className={reviewWarn}>(low confidence) </span> : null}
              {finding.file === undefined || finding.line === undefined ? null : (
                <code className={reviewChip} data-testid={`run-detail.review.finding.${String(index + 1)}.place`}>
                  <EditorLink root="worktree" path={finding.file} line={finding.line}>{`${finding.file}:${String(finding.line)}`}</EditorLink>
                </code>
              )}
              {` ${finding.text}`}
            </li>
          ))}
        </ul>
      )}
      <hr />
      <p>{FOOTER}</p>
    </>
  );
}

function Dropped({ review, runId }: { review: Review; runId: string }) {
  const count = review.dropped;
  if (count === null || count === 0) return null;
  const words = count === 1 ? '1 finding dropped' : `${String(count)} findings dropped`;
  // Code drops a finding with no such line, so there can be drops and no filter step.
  return review.filtered
    ? <Link className={reviewDropped} to={`/runs/${runId}/steps/filter-1`} data-testid="run-detail.review.dropped">{`${words} by filter-1 \u2192`}</Link>
    : <p className={reviewAside} data-testid="run-detail.review.dropped">{words}</p>;
}

export function ReviewDraft() {
  const { review, run_id: runId } = useRun();
  const [mode, setMode] = useState<'rendered' | 'raw'>('rendered');
  if (review === null) return <Navigate to={`/runs/${runId}`} replace />;
  const text = review.text;
  if (text === null) {
    return (
      <div className={reviewTab}>
        <EmptyPanel
          title="No review.md to show"
          why="review.md is not in the run folder, or cannot be read as UTF-8."
          testId="run-detail.review.empty"
          whyTestId="run-detail.review.empty.why"
        />
      </div>
    );
  }
  return (
    <div className={reviewTab}>
      <Panel pad="bar">
        <ViewerHeader layout="inline" title={<EditorLink root="run" path="review.md">review.md</EditorLink>} meta={'final review draft \u00b7 read-only'} note={'Draft only \u2014 nothing was posted to the pull request.'}>
          <RenderedRaw mode={mode} onMode={setMode} testId="run-detail.review.toggle" />
          <CopyButton text={text} label="Copy review.md" testId="run-detail.review.copy" className={reviewCopy} />
        </ViewerHeader>
      </Panel>
      <Panel radius="table" tone="code" pad="document">
        {mode === 'raw'
          ? <pre className={reviewRaw} data-testid="run-detail.review.raw">{text}</pre>
          : (
            <div className={reviewProse} data-testid="run-detail.review.body">
              {review.draft === null
                ? <SafeMarkdown>{text}</SafeMarkdown>
                : <Draft draft={review.draft} />}
            </div>
          )}
        <Dropped review={review} runId={runId} />
      </Panel>
    </div>
  );
}
