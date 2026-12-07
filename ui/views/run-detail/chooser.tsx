import { Link } from 'react-router';

import type { ListRun } from '../run-list/display';
import { chooser, chooserLink } from './run-detail.css';

export function Chooser({ ticket, runs }: { ticket: string; runs: ListRun[] }) {
  return (
    <ul className={chooser}>
      {runs.map((run) => {
        const id = run.run_id ?? '';
        return (
          <li key={id}>
            <Link className={chooserLink} to={`/${ticket}?run=${id}`} data-testid={`run-detail.chooser.${id}`}>
              {`${id} ${run.repo ?? ''} ${run.status ?? ''}`}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
