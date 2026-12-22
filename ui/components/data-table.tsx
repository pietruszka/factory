import type { ReactNode } from 'react';

import { table, wrap } from './data-table.css';

export { cell, head, table } from './data-table.css';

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
