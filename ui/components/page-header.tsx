import { Fragment, type ReactNode } from 'react';
import { Link } from 'react-router';

import { crumb, crumbLink, meta, summary, title, titleRow } from './page-header.css';

export { metaItem, metaKey } from './page-header.css';

export function Breadcrumb({ items }: { items: readonly { label: string; to?: string }[] }) {
  return (
    <p className={crumb}>
      {items.map((item, index) => (
        <Fragment key={`${item.label}-${String(index)}`}>
          {index === 0 ? null : <span>/</span>}
          {item.to === undefined ? <span>{item.label}</span> : <Link className={crumbLink} to={item.to}>{item.label}</Link>}
        </Fragment>
      ))}
    </p>
  );
}

export function PageHeader({
  title: heading,
  titleTestId,
  summary: line,
  summaryTestId,
  children,
}: {
  title: ReactNode;
  titleTestId?: string;
  summary?: ReactNode;
  summaryTestId?: string;
  children?: ReactNode;
}) {
  return (
    <>
      <div className={titleRow}>
        <h1 className={title} data-testid={titleTestId}>{heading}</h1>
        {line === undefined ? null : <p className={summary} data-testid={summaryTestId}>{line}</p>}
      </div>
      {children === undefined ? null : <div className={meta}>{children}</div>}
    </>
  );
}
