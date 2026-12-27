import type { ReactNode } from 'react';

function safeHref(href: string | undefined): string | null {
  if (href === undefined || href === '') return null;
  try {
    const url = new URL(href);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return href;
  } catch {
    return null;
  }
}

export function PlanLink({ href, children }: { href?: string; children?: ReactNode }) {
  const safe = safeHref(href);
  if (safe === null) return <span>{children}</span>;
  return <a href={safe} rel="noreferrer">{children}</a>;
}

export function PlanImage({ alt }: { alt?: string }) {
  if (alt === undefined || alt === '') return null;
  return <span>{alt}</span>;
}
