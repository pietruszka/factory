import type { ReactNode } from 'react';

import { chip, chipOn } from './filter-chip.css';

export function FilterChip({
  variant,
  pressed,
  testId,
  ariaLabel,
  onClick,
  children,
}: {
  variant: 'list' | 'log' | 'conversation';
  pressed: boolean;
  testId: string;
  ariaLabel?: string;
  onClick: () => void;
  children: ReactNode;
}) {
  const className = variant === 'log'
    ? chip.log
    : pressed
      ? chipOn[variant]
      : chip[variant];
  return (
    <button type="button" className={className} aria-pressed={pressed} aria-label={ariaLabel} data-testid={testId} onClick={onClick}>
      {children}
    </button>
  );
}
