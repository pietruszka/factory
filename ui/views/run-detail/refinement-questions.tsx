import type { RefinementBody } from '../../hooks/use-refinement';
import { RefinementPanel } from './refinement-panel';
import { accent, list, muted, row, title } from './refinement.css';

export function Questions({ questions }: { questions: RefinementBody['questions'] }) {
  return (
    <RefinementPanel title="Pending questions" note={{ text: `${questions.length} · each has a recommended default`, testId: 'refinement.questions.count' }}>
      <ol className={list}>
        {questions.map((entry) => (
          <li key={entry.number} className={row} data-testid={`refinement.questions.${entry.number}`}>
            <span className={accent}>{entry.number}</span>
            <div>
              <p className={title}>{entry.question}</p>
              <p className={muted}>{`Recommended: ${entry.recommended}`}</p>
            </div>
          </li>
        ))}
      </ol>
    </RefinementPanel>
  );
}
