import type { ReactNode } from 'react';

import { kickerInline, labelRow, reviewRow } from './step-detail.css';

/** A label and its values in an Outputs card. The review card sets its own gaps, so it uses `variant="review"`. */
export function LabelRow({ label, variant = 'step', children }: { label: string; variant?: 'step' | 'review'; children: ReactNode }) {
  return (
    <div className={variant === 'review' ? reviewRow : labelRow}>
      <span className={kickerInline}>{label}</span>
      {children}
    </div>
  );
}
