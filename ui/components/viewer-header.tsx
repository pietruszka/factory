import type { ReactNode } from 'react';

import { viewerInline, viewerKicker, viewerMeta, viewerNote, viewerStacked, viewerTitle, viewerTitles } from './viewer-header.css';

/** The head of a file viewer: its name, a meta line and the controls. */
export function ViewerHeader({ layout, title, meta, metaTestId, note, children }: {
  /** `inline` puts the name and meta on one row. `stacked` puts the meta under the name. */
  layout: 'inline' | 'stacked';
  title: ReactNode;
  meta: string;
  metaTestId?: string;
  note?: string;
  children?: ReactNode;
}) {
  const line = <p className={viewerMeta} data-testid={metaTestId}>{meta}</p>;
  if (layout === 'stacked') {
    return (
      <div className={viewerStacked}>
        <div className={viewerTitles}>
          <span className={viewerKicker}>{title}</span>
          {line}
        </div>
        {children}
      </div>
    );
  }
  return (
    <div className={viewerInline}>
      <p className={viewerTitle}>{title}</p>
      {line}
      {note === undefined ? null : <p className={`${viewerMeta} ${viewerNote}`}>{note}</p>}
      {children}
    </div>
  );
}
