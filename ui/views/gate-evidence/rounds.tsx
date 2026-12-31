import { Fragment, type ReactNode } from 'react';

import type { Shown } from './check-lines';
import { roundHead } from './gate-evidence.css';

/** The table rows of each round, the newest round first and in it the results that are not a pass first. One round has no heading. */
export function Rounds<Row extends { id: number | null; round: number; shown: Shown }>({ rows, columns, testId, children }: {
  rows: readonly Row[];
  columns: number;
  testId: string;
  children: (row: Row) => ReactNode;
}) {
  const latest = Math.max(...rows.map((row) => row.round));
  const rounds = [...new Set(rows.map((row) => row.round))].sort((a, b) => b - a);
  return (
    <tbody>
      {rounds.map((round) => {
        const own = rows.filter((row) => row.round === round);
        const failed = own.filter((row) => row.shown.data !== 'pass');
        const word = failed.length === 0 ? 'passed' : `${failed.length} not passed`;
        return (
          <Fragment key={round}>
            {rounds.length === 1 ? null : (
              <tr><th className={roundHead} colSpan={columns} scope="rowgroup" data-testid={`${testId}.round.${round}`}>{`Round ${round}${round === latest ? ' \u00b7 latest' : ''} \u00b7 ${word}`}</th></tr>
            )}
            {[...failed, ...own.filter((row) => row.shown.data === 'pass')].map((row) => <Fragment key={row.id}>{children(row)}</Fragment>)}
          </Fragment>
        );
      })}
    </tbody>
  );
}
