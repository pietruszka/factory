import { describe, expect, test } from 'vitest';

import { lockfileCheck } from '../../src/verify/lockfile.js';

const PLAN = '---\nallowed_paths:\n  - package.json\n---\n\n# Goal\n\nBump `eslint` to 9.2.0.\n\n## Steps\n\nLeave vitest alone.\n';
const TICKET = 'Bump eslint from 9.1.0 to 9.2.0. vitest and eslint.config.js stay.';

const check = (path: string, base: string | undefined, now: string | undefined | null) =>
  lockfileCheck({ files: [{ path, base, now }], ticket: TICKET, plan: PLAN });

const pnpm = (eslint: string, espree: string, vitest: string): string => `lockfileVersion: '9.0'
importers:
  .:
    devDependencies:
      eslint: { specifier: ${eslint}, version: ${eslint} }
      vitest: { specifier: ${vitest}, version: ${vitest} }
packages:
  eslint@${eslint}: {}
  espree@${espree}: {}
  vitest@${vitest}: {}
snapshots:
  eslint@${eslint}:
    dependencies:
      espree: ${espree}
  espree@${espree}: {}
  vitest@${vitest}: {}
`;

const classic = (eslint: string, espree: string, vitest: string): string => `# yarn lockfile v1


eslint@^${eslint}:
  version "${eslint}"
  dependencies:
    espree "^${espree}"

espree@^${espree}:
  version "${espree}"

vitest@^${vitest}:
  version "${vitest}"
`;

const berry = (eslint: string, espree: string, vitest: string): string => `__metadata:
  version: 8
"eslint@npm:^${eslint}":
  version: ${eslint}
  dependencies:
    espree: "npm:^${espree}"
"espree@npm:^${espree}":
  version: ${espree}
"example@workspace:.":
  version: 0.0.0-use.local
  dependencies:
    eslint: "npm:^${eslint}"
    vitest: "npm:^${vitest}"
"vitest@npm:^${vitest}":
  version: ${vitest}
`;

describe.each([
  ['pnpm-lock.yaml', pnpm],
  ['yarn.lock', classic],
  ['yarn.lock', berry],
])('%s', (path, lock) => {
  const base = lock('9.1.0', '10.0.0', '3.0.0');

  test('the named package and what it depends on may change', () => {
    expect(check(path, base, lock('9.2.0', '10.1.0', '3.0.0'))).toEqual([{ item: path, ok: true }]);
  });

  test('another package may not, even when the text mentions it outside the goal', () => {
    expect(check(path, base, lock('9.2.0', '10.1.0', '3.1.0'))).toEqual([{ item: path, ok: false, note: 'unintended packages: vitest' }]);
  });
});

test('a lockfile that cannot be read fails', () => {
  const row = [{ item: 'package-lock.json', ok: false, note: 'cannot read this lockfile' }];
  expect(check('package-lock.json', undefined, '{"lockfileVersion":1,"dependencies":{}}')).toEqual(row);
  expect(check('package-lock.json', '{"packages":{}}', 'not json')).toEqual(row);
  expect(check('package-lock.json', '{"packages":{}}', null)).toEqual(row);
  expect(check('yarn.lock', undefined, 'junk\n')).toEqual([{ item: 'yarn.lock', ok: false, note: 'cannot read this lockfile' }]);
});

test('no lockfile change passes', () => {
  expect(lockfileCheck({ files: [], ticket: TICKET, plan: PLAN })).toEqual([{ item: 'lockfile', ok: true, note: 'lockfile unchanged' }]);
});
