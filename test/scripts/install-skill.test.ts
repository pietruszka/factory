import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import { runInstall } from '../../scripts/install-skill.js';
import { cleanupTempHomes, makeTempHome } from '../support/temp-home.js';

afterEach(cleanupTempHomes);

describe('the skill install script', () => {
  test('with no argument it installs under <home>/.agents/skills', () => {
    const home = makeTempHome();
    const printed: string[] = [];

    const code = runInstall({ env: { HOME: home }, argv: [], stdout: (text) => printed.push(text) });

    expect(code).toBe(0);
    expect(readdirSync(join(home, '.agents', 'skills'), { recursive: true }).map(String).sort()).toEqual([
      'factory',
      'factory/SKILL.md',
    ]);
    expect(printed).toEqual([`Installed ${join(home, '.agents', 'skills', 'factory', 'SKILL.md')}\n`]);
  });

  test('a folder argument wins and a second run says it is up to date', () => {
    const target = makeTempHome();
    const printed: string[] = [];
    const stdout = (text: string): void => {
      printed.push(text);
    };

    runInstall({ env: {}, argv: [target], stdout });
    printed.length = 0;
    runInstall({ env: {}, argv: [target], stdout });

    expect(printed).toEqual([`Already up to date: ${join(target, 'factory', 'SKILL.md')}\n`]);
  });
});
