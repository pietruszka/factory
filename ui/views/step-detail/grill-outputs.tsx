import type { ReactNode } from 'react';
import { Link } from 'react-router';

import { EmptyPanel } from '../../components/empty-state';
import { Panel } from '../../components/panel';
import { SectionHeader } from '../../components/section-header';
import { StatusBadge } from '../../components/status-badge';
import type { StepFiles } from '../../hooks/use-run-step';
import {
  filterChip, filterTags, grillBody, grillCheck, grillGroup, grillKey, grillList, grillLine, grillNumber, grillRow, grillTitle,
  kickerInline, note, outputsLink, refineHead,
} from './step-detail.css';

type Grill = NonNullable<StepFiles['grill_outputs']>;

/** The reply can also be sent back for JSON that does not parse, so the check is named only when its words are there. */
export function byCitationCheck({ attempts }: Grill): boolean {
  return attempts.some((item) => item.problems?.includes('bad citations') === true);
}

function checkLine(outputs: Grill, passed: number | undefined): string {
  const on = `passed on attempt ${String(passed ?? 1)}`;
  if (!outputs.sent_back) return `Citation check \u00b7 ${on} \u00b7 the reply was not sent back`;
  return byCitationCheck(outputs)
    ? `Citation check \u00b7 sent the reply back once \u00b7 ${on}`
    : `Citation check \u00b7 ${on} \u00b7 the reply was sent back once for another problem`;
}

function CitationCheck({ outputs }: { outputs: Grill }) {
  return (
    <Panel radius="table" pad="finding" className={grillCheck}>
      <p className={filterTags}>
        <StatusBadge tone="ok" size="log" dot={false}>passed</StatusBadge>
        <span className={grillTitle} data-testid="step-detail.grill.check">{checkLine(outputs, outputs.attempts.at(-1)?.attempt)}</span>
      </p>
      {outputs.sent_back ? outputs.attempts.map((item) => (
        <p key={item.attempt} className={grillRow}>
          <span className={kickerInline}>{`Attempt ${item.attempt}`}</span>
          <span className={grillLine} data-testid={`step-detail.grill.attempt.${item.attempt}`}>
            {[item.status, item.status === 'done' ? null : item.exit_reason, item.problems].filter((part) => part !== null).join(' \u00b7 ')}
          </span>
        </p>
      )) : null}
    </Panel>
  );
}

/** One list of the reply. An empty list keeps its heading, so a count of 0 is visible. */
function Group({ title, about, children }: { title: string; about: string; children: ReactNode }) {
  return (
    <section className={grillGroup}>
      <SectionHeader title={title}><span className={note}>{about}</span></SectionHeader>
      <ul className={grillList}>{children}</ul>
    </section>
  );
}

function Entry({ id, lead, title, tag, line, citations = [] }: {
  id: string;
  lead: ReactNode;
  title: string;
  tag?: string;
  line: string;
  citations?: readonly string[];
}) {
  return (
    <Panel as="li" radius="table" pad="finding" className={grillBody}>
      <span className={grillKey}>{lead}</span>
      <div data-testid={`step-detail.grill.${id}`}>
        <p className={filterTags}>
          <span className={grillTitle}>{title}</span>
          {tag === undefined ? null : <StatusBadge tone="neutral" size="log" dot={false}>{tag}</StatusBadge>}
        </p>
        <p className={grillLine}>{line}</p>
        {citations.length === 0 ? null : (
          <p className={filterTags}>
            {citations.map((citation) => <code key={citation} className={filterChip}>{citation}</code>)}
          </p>
        )}
      </div>
    </Panel>
  );
}

const numbered = (value: number) => <span className={grillNumber}>{value}</span>;

export function GrillOutputs({ outputs, runId }: { outputs: Grill; runId: string }) {
  if (outputs.gap !== null) {
    const later = outputs.replaced_by;
    return (
      <EmptyPanel
        title={later === null ? 'No grill.json for this step' : 'A later grill replaced this reply'}
        why={later === null
          ? 'grill.json is missing or cannot be read, so there is nothing to show.'
          : `grill.json now holds the reply of ${later.step}, attempt ${String(later.attempt)}. The Conversation tab has the log of this one.`}
        testId="step-detail.grill.gap"
      />
    );
  }
  const { answers, defaults, questions, criteria } = outputs;
  return (
    <>
      <div className={refineHead}>
        <span data-testid="step-detail.grill.summary">
          {`${String(answers.length)} answered from the repo \u00b7 ${String(defaults.length)} You Decide \u00b7 ${String(questions.length)} open questions \u00b7 ${String(criteria.length)} criteria`}
        </span>
        <Link className={outputsLink} to={`/runs/${runId}/refinement`} data-testid="step-detail.grill.refinement">{'Refinement tab \u2192'}</Link>
      </div>
      <CitationCheck outputs={outputs} />
      <Group title="Answered from the repo" about={`${String(answers.length)} \u00b7 from decisions.md`}>
        {answers.map((item, index) => (
          <Entry key={index} id={`answer.${String(index + 1)}`} lead={numbered(index + 1)} title={item.question} line={`Answer: ${item.answer}`} citations={item.citations} />
        ))}
      </Group>
      <Group title="You Decide" about={`${String(defaults.length)} \u00b7 default from repo precedent \u00b7 reversible`}>
        {defaults.map((item, index) => (
          <Entry key={index} id={`default.${String(index + 1)}`} lead={numbered(index + 1)} title={item.question} line={`Default: ${item.choice} Undo: ${item.undo}`} citations={item.citations} />
        ))}
      </Group>
      <Group title="Open questions" about={`${String(questions.length)} \u00b7 from questions.md \u00b7 each has a recommended answer`}>
        {questions.map((item) => (
          <Entry key={item.number} id={`question.${String(item.number)}`} lead={numbered(item.number)} title={item.question} tag={item.kind} line={`Recommended: ${item.recommended}`} />
        ))}
      </Group>
      <Group title="Criteria" about={`${String(criteria.length)} \u00b7 from refined-acs.md`}>
        {criteria.map((item) => (
          <Entry
            key={item.number}
            id={`criterion.AC-${String(item.number)}`}
            lead={<><StatusBadge tone="neutral" size="log" dot={false}>{item.check}</StatusBadge><span className={outputsLink}>{`AC-${String(item.number)}`}</span></>}
            title={item.text}
            line={`Check: ${item.how}`}
          />
        ))}
      </Group>
    </>
  );
}
