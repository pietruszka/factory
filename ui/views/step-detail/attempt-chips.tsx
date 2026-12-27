import { Link } from 'react-router';

import { attempt, attempts } from './step-detail.css';

/** The attempts of one step. The current one is not a link. */
export function AttemptChips({ chips, current }: {
  chips: readonly { attempt: number; label: string; to: string; testId?: string }[];
  current: string;
}) {
  return (
    <div className={attempts}>
      {chips.map((chip) => String(chip.attempt) === current
        ? <span key={chip.attempt} className={attempt} aria-current="page" data-testid={chip.testId}>{chip.label}</span>
        : <Link key={chip.attempt} className={attempt} data-testid={chip.testId} to={chip.to}>{chip.label}</Link>)}
    </div>
  );
}
