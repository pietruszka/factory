import { Link } from 'react-router';

import { attempt, attempts, note } from './step-detail.css';

/** The attempts of one step, when there is more than one. The current one is not a link. `about` is the line after them. */
export function AttemptChips({ chips, current, about, tone }: {
  chips: readonly { attempt: number; label: string; to: string; testId?: string }[];
  current: string;
  about?: string;
  /** Colour of the current chip. The accent when left out. */
  tone?: 'amber' | 'attention';
}) {
  if (chips.length < 2) return about === undefined ? null : <div className={attempts}><span className={note} data-testid="step-detail.attempts.note">{about}</span></div>;
  return (
    <div className={attempts}>
      {chips.map((chip) => String(chip.attempt) === current
        ? <span key={chip.attempt} className={attempt} aria-current="page" data-variant={tone} data-testid={chip.testId}>{chip.label}</span>
        : <Link key={chip.attempt} className={attempt} data-testid={chip.testId} to={chip.to}>{chip.label}</Link>)}
      {about === undefined ? null : <span className={note} data-testid="step-detail.attempts.note">{about}</span>}
    </div>
  );
}
