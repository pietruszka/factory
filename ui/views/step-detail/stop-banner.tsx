import { Fragment, type ReactNode } from 'react';

import { SectionHeader } from '../../components/section-header';
import type { variant } from '../../format';
import { bannerGrid, bannerKey, bannerTitle, convBanner, partialBanner, shotMeta, warnTitle } from './step-detail.css';

type Look =
  | { look: 'conversation'; tone: 'err' | 'warn' }
  /** `at` is the stop time, shown beside the title. */
  | { look: 'screenshots'; tone: ReturnType<typeof variant>; at: string };

/** Says that a stop cut the stream or the screenshots short, and what was kept. */
export function StopBanner({ title, testId, rows, ...props }: Look & {
  title: string;
  testId: string;
  rows: readonly { label: string; value: ReactNode }[];
}) {
  const grid = (
    <div className={bannerGrid}>
      {rows.map((row) => (
        <Fragment key={row.label}>
          <span className={bannerKey}>{row.label}</span>
          {row.value}
        </Fragment>
      ))}
    </div>
  );
  if (props.look === 'conversation') {
    return (
      <div className={convBanner} data-variant={props.tone}>
        <p className={bannerTitle} data-testid={testId} data-variant={props.tone}>{title}</p>
        {grid}
      </div>
    );
  }
  return (
    <aside className={partialBanner} data-variant={props.tone === 'attention' ? 'attention' : 'amber'}>
      <SectionHeader variant="step">
        <p className={`${bannerTitle} ${warnTitle}`} data-variant={props.tone} data-testid={testId}>{title}</p>
        <p className={shotMeta}>{props.at}</p>
      </SectionHeader>
      {grid}
    </aside>
  );
}
