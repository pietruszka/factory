import { Panel } from '../../components/panel';
import { SectionHeader } from '../../components/section-header';
import type { RefinementBody } from '../../hooks/use-refinement';
import { accent, list, muted, row, title } from './refinement.css';

export function Questions({ questions }: { questions: RefinementBody['questions'] }) {
  return (
    <Panel pad="rail">
      <SectionHeader title="Pending questions">
        <span className={muted} data-testid="refinement.questions.count">{`${questions.length} · each has a recommended default`}</span>
      </SectionHeader>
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
    </Panel>
  );
}
