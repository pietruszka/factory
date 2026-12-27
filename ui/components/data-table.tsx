import type { ReactNode } from 'react';

import { cell, head, table, wrap } from './data-table.css';

export { cell } from './data-table.css';

export function DataTable({
  density,
  tableClassName,
  children,
}: {
  density: 'run' | 'gate';
  tableClassName?: string;
  children: ReactNode;
}) {
  return (
    <div className={wrap}>
      <table className={tableClassName === undefined ? table[density] : `${table[density]} ${tableClassName}`}>
        {children}
      </table>
    </div>
  );
}

/** The header row of a `DataTable`. `cellClassName` replaces the density's cell class. */
export function TableHead({ density, columns, cellClassName = cell[density] }: {
  density: 'run' | 'gate';
  columns: readonly (string | { label: string; className: string; testId?: string })[];
  cellClassName?: string;
}) {
  const base = `${cellClassName} ${head[density]}`;
  return (
    <thead>
      <tr>
        {columns.map((column) => typeof column === 'string'
          ? <th key={column} className={base}>{column}</th>
          : <th key={column.label} className={`${base} ${column.className}`} data-testid={column.testId}>{column.label}</th>)}
      </tr>
    </thead>
  );
}
