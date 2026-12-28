import type { RefinementBody } from '../../hooks/use-refinement';
import { RefinementPanel } from './refinement-panel';
import { accent, list, muted, row, title } from './refinement.css';

/** Approving the run accepts every recommended answer. */
export function Questions({ questions, approval }: Pick<RefinementBody, 'questions' | 'approval'>) {
  const approved = approval !== null;
  return (
    <RefinementPanel
      title={approved ? 'Answered questions' : 'Pending questions'}
      note={{ text: `${questions.length} · ${approved ? 'recommended answers accepted' : 'each has a recommended default'}`, testId: 'refinement.questions.count' }}
    >
      <ol className={list}>
        {questions.map((entry) => (
          <li key={entry.number} className={row} data-testid={`refinement.questions.${entry.number}`}>
            <span className={accent}>{entry.number}</span>
            <div>
              <p className={title}>{entry.question}</p>
              <p className={muted}>{`${approved ? 'Accepted recommended' : 'Recommended'}: ${entry.recommended}`}</p>
            </div>
          </li>
        ))}
      </ol>
    </RefinementPanel>
  );
}
