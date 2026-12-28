import { Fragment, type ReactNode } from 'react';

import { EditorLink } from '../../components/editor-link';
import type { RefinementBody } from '../../hooks/use-refinement';
import { RefinementPanel } from './refinement-panel';
import { accent, columns, list, muted, row, sourceLine, title } from './refinement.css';

const BY = { cited: 'agent · cited', you_decide: 'You Decide · reversible' } as const;

/** Each `file:line` as its own link, separated by commas. */
function citationLinks(citations: readonly string[]): ReactNode {
  return citations.map((citation, index) => {
    const at = citation.lastIndexOf(':');
    return (
      <Fragment key={index}>
        {index === 0 ? null : ', '}
        <EditorLink root="worktree" path={citation.slice(0, at)} line={Number(citation.slice(at + 1))}>{citation}</EditorLink>
      </Fragment>
    );
  });
}

/** `decisions.md` beside `refined-acs.md`. `accepted` is the open questions that the approval answered. */
export function Documents({ decisions, criteria, accepted }: Pick<RefinementBody, 'decisions' | 'criteria'> & { accepted: RefinementBody['questions'] }) {
  const rows = decisions === null ? null : [
    ...decisions.map(({ kind, question, outcome, citations }) => ({ question, outcome, source: citationLinks(citations), by: BY[kind] })),
    ...accepted.map(({ number, question }) => ({ question, outcome: null, source: `question ${number} · accepted`, by: 'accepted · recommended' })),
  ];
  return (
    <div className={columns}>
      <RefinementPanel title={<EditorLink root="run" path="decisions.md">decisions.md</EditorLink>} note={{ text: rows === null ? 'not in the run folder' : `${rows.length} decisions · local run folder`, testId: 'refinement.decisions.count' }}>
        <ul className={list}>
          {rows?.map((entry, index) => (
            <li key={index} data-testid={`refinement.decisions.${index + 1}`}>
              <p className={title}>{entry.question}</p>
              {entry.outcome === null ? null : <p className={muted}>{entry.outcome}</p>}
              <div className={sourceLine}>
                <p className={accent} data-testid={`refinement.decisions.${index + 1}.source`}>{entry.source}</p>
                <p className={muted} data-testid={`refinement.decisions.${index + 1}.by`}>{entry.by}</p>
              </div>
            </li>
          ))}
        </ul>
      </RefinementPanel>
      <RefinementPanel title={<EditorLink root="run" path="refined-acs.md">refined-acs.md</EditorLink>} note={{ text: criteria === null ? 'not in the run folder' : `${criteria.length} ACs · numbered`, testId: 'refinement.criteria.count' }}>
        <ul className={list}>
          {criteria?.map((entry) => (
            <li key={entry.number} className={row} data-testid={`refinement.criteria.AC-${entry.number}`}>
              <span className={accent}>{`AC-${entry.number}`}</span>
              <div>
                <p className={title}>{entry.text}</p>
                <p className={muted}>{`checked by ${entry.check}: ${entry.how}`}</p>
              </div>
            </li>
          ))}
        </ul>
      </RefinementPanel>
    </div>
  );
}
