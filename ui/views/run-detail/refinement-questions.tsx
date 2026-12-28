import type { RefinementBody } from '../../hooks/use-refinement';
import { RefinementPanel } from './refinement-panel';
import { muted, questionNumber, questionRow, ruledList, title } from './refinement.css';

/** Approving the run accepts every recommended answer. */
export function Questions({ questions, approval }: Pick<RefinementBody, 'questions' | 'approval'>) {
  const approved = approval !== null;
  return (
    <RefinementPanel
      title={approved ? 'Questions' : 'Pending questions'}
      note={{ text: `${questions.length} · ${approved ? 'answered · recommended answers accepted on approval' : 'each has a recommended default'}`, testId: 'refinement.questions.count' }}
    >
      <ol className={ruledList}>
        {questions.map((entry) => (
          <li key={entry.number} className={questionRow} data-testid={`refinement.questions.${entry.number}`}>
            <span className={questionNumber}>{entry.number}</span>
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
