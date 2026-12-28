import type { ReactNode } from 'react';

import { textButton } from './text-button.css';

export function TextButton({
  children,
  className,
  testId,
  href,
  title,
  onClick,
}: {
  children: ReactNode;
  className?: string;
  testId?: string;
  href?: string;
  /** Shown on hover. Links only. */
  title?: string;
  onClick?: () => void;
}) {
  const cls = className === undefined ? textButton : `${textButton} ${className}`;
  if (href !== undefined) {
    return <a className={cls} href={href} title={title} data-testid={testId}>{children}</a>;
  }
  return <button type="button" className={cls} data-testid={testId} onClick={onClick}>{children}</button>;
}
