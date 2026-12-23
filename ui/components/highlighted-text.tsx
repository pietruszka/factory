import type { ReactNode } from 'react';

import { highlightSource, type HastChild, type HastElement, type HastText, type HighlightLang } from '../lib/highlight';
import { token } from './highlighted-text.css';

const KIND: Record<string, keyof typeof token> = {
  property: 'property',
  key: 'property',
  atrule: 'property',
  variable: 'property',
  'class-name': 'property',
  string: 'string',
  scalar: 'string',
  plain: 'string',
  'template-string': 'string',
  regex: 'string',
  number: 'atom',
  boolean: 'atom',
  null: 'atom',
  keyword: 'atom',
  datetime: 'atom',
  important: 'atom',
  builtin: 'atom',
  constant: 'atom',
  function: 'property',
  comment: 'comment',
  punctuation: 'punctuation',
  operator: 'punctuation',
  interpolation: 'punctuation',
  fence: 'fence',
  inserted: 'inserted',
  deleted: 'deleted',
  coord: 'coord',
};

function tokenClass(className: readonly string[] | undefined): string | undefined {
  if (className === undefined) return undefined;
  for (const name of className) {
    if (name === 'token') continue;
    const kind = KIND[name];
    if (kind !== undefined) return token[kind];
  }
  return undefined;
}

function renderChild(child: HastChild, index: number): ReactNode {
  if (child.type === 'text') {
    const text: HastText = child;
    return text.value;
  }
  const element: HastElement = child;
  return (
    <span key={index} className={tokenClass(element.properties?.className)}>
      {element.children.map(renderChild)}
    </span>
  );
}

export function HighlightedText({ lang, source }: { lang: HighlightLang; source: string }): ReactNode {
  const root = highlightSource(source, lang);
  if (root === null) return source;
  return root.children.map(renderChild);
}
