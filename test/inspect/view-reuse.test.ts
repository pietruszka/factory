import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, test } from 'vitest';

const VIEWS = join(import.meta.dirname, '../../ui/views');

/** Boxes with their own border, radius and background that `Panel` is not. */
const ALLOWED = [
  'run-detail/run-detail.css.ts logPayload', // a code block inside a table row
  'step-detail/step-detail.css.ts viewerPanel', // the pop-up screenshot viewer
];

/** Names of the styles in a stylesheet that redeclare the box `ui/components/panel.tsx` draws. */
function panelCopies(source: string): string[] {
  return source.split(/^(?=(?:export )?const )/m).flatMap((block) => {
    const name = /^(?:export )?const (\w+)/.exec(block)?.[1];
    const copy =
      /\bborder: `1px solid/.test(block) &&
      /\bborderRadius: vars\.radius\.(card|panel|table)\b/.test(block) &&
      /\bbackground(Color)?: vars\.color\.(panel|codeBg|bg)\b/.test(block);
    return name !== undefined && copy ? [name] : [];
  });
}

test('a view uses Panel instead of rebuilding its box', () => {
  const found = readdirSync(VIEWS, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.css.ts'))
    .flatMap((file) => panelCopies(readFileSync(join(VIEWS, file), 'utf8')).map((name) => `${file} ${name}`));
  // Exact match, so an exception that no longer applies has to be removed too.
  expect(found.sort()).toEqual(ALLOWED);
});

test('the reuse table in AGENTS.md names every shared component', () => {
  const root = join(import.meta.dirname, '../..');
  const rows = readFileSync(join(root, 'AGENTS.md'), 'utf8').split('\n').filter((line) => line.startsWith('| '));
  const missing = readdirSync(join(root, 'ui/components'))
    .filter((file) => file.endsWith('.tsx'))
    .flatMap((file) => {
      const source = readFileSync(join(root, 'ui/components', file), 'utf8');
      const names = [...source.matchAll(/^export function ([A-Z]\w*)/gm)].map((match) => match[1]);
      return names.filter((name) => !rows.some((row) => row.includes(`\`${name}\``) && row.includes(`\`${file}\``)));
    });
  expect(missing).toEqual([]);
});

test('a view uses the shared component instead of its classes', () => {
  const classes = /\b(emptyMark|emptyPanel|emptyTitle|emptyWhy|metaItem|metaKey|tabClass|tabButton|tabOn|tabMark)\b|components\/tab-bar\.css/;
  const found = readdirSync(VIEWS, { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.tsx?$/.test(file) && classes.test(readFileSync(join(VIEWS, file), 'utf8')));
  expect(found).toEqual([]);
});
