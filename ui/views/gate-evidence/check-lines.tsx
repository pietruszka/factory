import type { GateResponse } from '../../hooks/use-gate-evidence';
import { lines, miss } from './gate-evidence.css';

/** What a gate or a verifier came to, in the words and the tone its badge shows. */
export interface Shown {
  text: string;
  data: 'pass' | 'failed' | 'inspected_nothing';
}

/** The check rows of one event. `markMisses` colours the rows that are not ok. */
export function CheckLines({ checks, testId, markMisses = false }: {
  checks: GateResponse['gates'][number]['checks'];
  testId: string;
  markMisses?: boolean;
}) {
  return (
    <span className={lines}>
      {checks.map((check) => (
        <span key={check.item} className={markMisses && !check.ok ? miss : undefined}>
          <span data-testid={`${testId}.row.${check.item}`}>{check.item}</span>
          {check.note === null ? null : (
            <>
              {' \u00b7 '}
              <span data-testid={`${testId}.row.${check.item}.note`}>{check.note}</span>
            </>
          )}
        </span>
      ))}
    </span>
  );
}
