import { refractor } from 'refractor/core';
import bash from 'refractor/bash';
import diff from 'refractor/diff';
import json from 'refractor/json';
import typescript from 'refractor/typescript';
import yaml from 'refractor/yaml';

export type GrammarToken = {
  pattern: RegExp;
  lookbehind?: boolean;
  greedy?: boolean;
  alias?: string | readonly string[];
  inside?: Grammar;
};

export type Grammar = {
  [name: string]: RegExp | GrammarToken | readonly (RegExp | GrammarToken)[];
};

export type HighlightLang = 'json' | 'yaml' | (string & {});

export type HastText = { type: 'text'; value: string };
export type HastElement = {
  type: 'element';
  tagName: string;
  properties?: { className?: readonly string[] };
  children: readonly HastChild[];
};
export type HastChild = HastText | HastElement;
export type HastRoot = { type: 'root'; children: readonly HastChild[] };

refractor.register(json);
refractor.register(yaml);
refractor.register(diff);
refractor.register(bash);
refractor.register(typescript);

const stockDiff = refractor.languages.diff;
if (stockDiff !== undefined) {
  // Git hunk headers append function context after the closing @@.
  Object.assign(stockDiff, {
    coord: [
      /^(?:\*{3}|-{3}|\+{3}).*$/m,
      /^@@.*@@.*$/m,
      /^\d.*$/m,
    ],
  });
}

const stockYaml = refractor.languages.yaml;
if (stockYaml !== undefined) {
  // register skips a second yaml, so this is the one in-module mutation. yml shares the object.
  const enhanced = {
    fence: { pattern: /^---[ \t]*$/m },
    ...stockYaml,
    // List-item `-` is punctuation, so the unquoted scalar lookbehind is the space after it.
    plain: {
      pattern: /([ \t]+)([^\s"'[\]{}|>#][^\n#]*?)(?=[ \t]*(?:$|#))/m,
      lookbehind: true,
      greedy: true,
      alias: 'string',
    },
  };
  refractor.languages.yaml = enhanced;
  refractor.languages.yml = enhanced;
}

export function registerGrammar(name: string, grammar: Grammar, aliases?: readonly string[]): void {
  const syntax = Object.assign(
    (prism: typeof refractor) => {
      prism.languages[name] = grammar;
    },
    { displayName: name },
  );
  refractor.register(syntax);
  if (aliases !== undefined) refractor.alias(name, [...aliases]);
}

function classNames(value: unknown): readonly string[] | undefined {
  if (typeof value === 'string') return value.split(/\s+/u);
  if (!Array.isArray(value)) return undefined;
  const names: string[] = [];
  for (const item of value) {
    if (typeof item === 'string') names.push(item);
  }
  return names;
}

function asChild(node: { type: string; value?: string; tagName?: string; properties?: { className?: unknown }; children?: readonly unknown[] }): HastChild | null {
  if (node.type === 'text' && typeof node.value === 'string') return { type: 'text', value: node.value };
  if (node.type !== 'element' || typeof node.tagName !== 'string' || node.children === undefined) return null;
  const children: HastChild[] = [];
  for (const child of node.children) {
    if (child === null || typeof child !== 'object' || !('type' in child)) continue;
    const converted = asChild(child as { type: string; value?: string; tagName?: string; properties?: { className?: unknown }; children?: readonly unknown[] });
    if (converted !== null) children.push(converted);
  }
  const names = classNames(node.properties?.className);
  const element: HastElement = { type: 'element', tagName: node.tagName, children };
  if (names !== undefined) element.properties = { className: names };
  return element;
}

export function highlightSource(source: string, lang: string): HastRoot | null {
  if (!refractor.registered(lang)) return null;
  const root = refractor.highlight(source, lang);
  const children: HastChild[] = [];
  for (const child of root.children) {
    const converted = asChild(child);
    if (converted !== null) children.push(converted);
  }
  return { type: 'root', children };
}
