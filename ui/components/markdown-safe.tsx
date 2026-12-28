import type { ReactNode } from 'react';
import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';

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

function PlanLink({ href, children }: { href?: string; children?: ReactNode }) {
  const safe = safeHref(href);
  if (safe === null) return <span>{children}</span>;
  return <a href={safe} rel="noreferrer">{children}</a>;
}

function PlanImage({ alt }: { alt?: string }) {
  if (alt === undefined || alt === '') return null;
  return <span>{alt}</span>;
}

/** Markdown from a run file: only http links stay links, and an image shows its alt text. */
export function SafeMarkdown({ code = 'code', children }: { code?: Components['code']; children: string }) {
  return (
    <Markdown remarkPlugins={[remarkGfm]} components={{ a: PlanLink, img: PlanImage, code }}>
      {children}
    </Markdown>
  );
}
