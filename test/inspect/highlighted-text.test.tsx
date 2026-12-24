// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';

import { HighlightedText } from '../../ui/components/highlighted-text';
import { registerGrammar, type GrammarToken } from '../../ui/lib/highlight';

afterEach(() => {
  cleanup();
});

function spanByText(container: HTMLElement, value: string): HTMLSpanElement | undefined {
  return Array.from(container.querySelectorAll('span')).find((node) => node.textContent === value);
}

test('JSON keys, strings and atoms keep distinct classes', () => {
  const source = JSON.stringify({ path: 'src/list.ts', ok: true, n: 2, z: null }, null, 2);
  const view = render(<HighlightedText lang="json" source={source} />);
  expect(view.container.textContent).toBe(source);
  const key = spanByText(view.container, '"path"');
  const str = spanByText(view.container, '"src/list.ts"');
  const yes = spanByText(view.container, 'true');
  const num = spanByText(view.container, '2');
  const nil = spanByText(view.container, 'null');
  expect(key?.className).not.toBe(str?.className);
  expect(yes?.className).toBe(num?.className);
  expect(yes?.className).toBe(nil?.className);
  expect(yes?.className).not.toBe(key?.className);
});

test('YAML keys, scalars, comments and fences keep their token classes', () => {
  const source = '---\nallowed_paths:\n  - src/list.ts\nnote: "quoted"\nok: true\n# note\n---';
  const view = render(<HighlightedText lang="yaml" source={source} />);
  expect(view.container.textContent).toBe(source);
  const key = spanByText(view.container, 'allowed_paths');
  const quoted = spanByText(view.container, '"quoted"');
  const plain = spanByText(view.container, 'src/list.ts');
  const yes = spanByText(view.container, 'true');
  const comment = spanByText(view.container, '# note');
  const fence = spanByText(view.container, '---');
  expect(key?.className).not.toBe(quoted?.className);
  expect(plain?.className).toBe(quoted?.className);
  expect(yes?.className).not.toBe(key?.className);
  expect(comment?.className).not.toBe(quoted?.className);
  expect(fence?.className).not.toBe(key?.className);
});

test('a custom grammar wraps its keyword and keeps the source text', () => {
  const keyword: GrammarToken = { pattern: /\bTODO\b/ };
  registerGrammar('flag', { keyword });
  const source = 'TODO later';
  const view = render(<HighlightedText lang="flag" source={source} />);
  expect(view.container.textContent).toBe(source);
  expect(spanByText(view.container, 'TODO')?.textContent).toBe('TODO');
});

test('an unknown language stays plain text', () => {
  const source = '<b>raw</b>';
  const view = render(<HighlightedText lang="plain" source={source} />);
  expect(view.container.textContent).toBe(source);
  expect(view.container.querySelector('span')).toBeNull();
});

const DIFF = [
  '--- a/src/list.ts',
  '+++ b/src/list.ts',
  '@@ -12,7 +12,14 @@ export function useFilterParam()',
  ' keep',
  '-old',
  '+new',
  '+also',
  ' tail',
  '',
].join('\n');

test('diff added, removed and hunk lines keep distinct classes', () => {
  const view = render(<HighlightedText lang="diff" source={DIFF} />);
  expect(view.container.textContent).toBe(DIFF);
  const removed = spanByText(view.container, '-old\n');
  const added = spanByText(view.container, '+new\n+also\n');
  const hunk = spanByText(view.container, '@@ -12,7 +12,14 @@ export function useFilterParam()');
  const oldFile = spanByText(view.container, '--- a/src/list.ts');
  const newFile = spanByText(view.container, '+++ b/src/list.ts');
  expect(removed?.className).not.toBe(added?.className);
  expect(removed?.className).not.toBe(hunk?.className);
  expect(added?.className).not.toBe(hunk?.className);
  expect(oldFile?.className).toBe(hunk?.className);
  expect(newFile?.className).toBe(hunk?.className);
});

const BASH = 'echo "$HOME"\nls -la\n# note\n';

test('bash, sh and shell highlight builtins, functions, variables and comments', () => {
  for (const lang of ['bash', 'sh', 'shell'] as const) {
    const view = render(<HighlightedText lang={lang} source={BASH} />);
    expect(view.container.textContent).toBe(BASH);
    const builtin = spanByText(view.container, 'echo');
    const fn = spanByText(view.container, 'ls');
    const variable = spanByText(view.container, '-la');
    const comment = spanByText(view.container, '# note');
    expect(builtin?.className).not.toBe('');
    expect(fn?.className).not.toBe('');
    expect(variable?.className).not.toBe('');
    expect(comment?.className).not.toBe('');
    expect(builtin?.className).not.toBe(fn?.className);
    expect(variable?.className).toBe(fn?.className);
    expect(comment?.className).not.toBe(builtin?.className);
    cleanup();
  }
});

const TS = 'export function greet(name: string): string {\n  return name;\n}\n';

test('typescript and ts highlight functions, builtins and keywords', () => {
  for (const lang of ['typescript', 'ts'] as const) {
    const view = render(<HighlightedText lang={lang} source={TS} />);
    expect(view.container.textContent).toBe(TS);
    const keyword = spanByText(view.container, 'export');
    const fn = spanByText(view.container, 'greet');
    const builtin = spanByText(view.container, 'string');
    expect(keyword?.className).toBeTruthy();
    expect(fn?.className).toBeTruthy();
    expect(builtin?.className).toBeTruthy();
    expect(fn?.className).not.toBe(keyword?.className);
    expect(builtin?.className).toBe(keyword?.className);
    cleanup();
  }
});
