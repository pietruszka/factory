import type { ReactNode } from 'react';

import { cardRow, kickerInline, labelRow, reviewRow } from './step-detail.css';

const ROW = { step: labelRow, review: reviewRow, card: cardRow } as const;

/** A label and its values in an Outputs card. The review card sets its own gaps, and `card` is a row in a box that has its own padding. */
export function LabelRow({ label, variant = 'step', children }: { label: string; variant?: keyof typeof ROW; children: ReactNode }) {
  return (
    <div className={ROW[variant]}>
      <span className={kickerInline}>{label}</span>
      {children}
    </div>
  );
}
