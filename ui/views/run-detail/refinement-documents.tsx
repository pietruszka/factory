import { Panel } from '../../components/panel';
import { SectionHeader } from '../../components/section-header';
import type { RefinementBody } from '../../hooks/use-refinement';
import { accent, columns, list, muted, row, title } from './refinement.css';

const BY = { cited: 'agent · cited', you_decide: 'You Decide · reversible' } as const;

/** `decisions.md` beside `refined-acs.md`. */
export function Documents({ decisions, criteria }: Pick<RefinementBody, 'decisions' | 'criteria'>) {
  return (
    <div className={columns}>
      <Panel pad="rail">
        <SectionHeader title="decisions.md">
          <span className={muted} data-testid="refinement.decisions.count">{decisions === null ? 'not in the run folder' : `${decisions.length} decisions`}</span>
        </SectionHeader>
        <ul className={list}>
          {decisions?.map((entry, index) => (
            <li key={index} data-testid={`refinement.decisions.${index + 1}`}>
              <p className={title}>{entry.question}</p>
              <p className={muted}>{entry.outcome}</p>
              <p className={accent}>{entry.citations.join(', ')}</p>
              <p className={muted}>{BY[entry.kind]}</p>
            </li>
          ))}
        </ul>
      </Panel>
      <Panel pad="rail">
        <SectionHeader title="refined-acs.md">
          <span className={muted} data-testid="refinement.criteria.count">{criteria === null ? 'not in the run folder' : `${criteria.length} ACs`}</span>
        </SectionHeader>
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
      </Panel>
    </div>
  );
}
