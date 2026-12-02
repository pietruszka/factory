import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import { installSkill } from '../../src/skill/install.js';
import { cleanupSkillFlow, driveTicket } from '../support/skill-flow.js';
import { cleanupTempHomes, makeTempHome } from '../support/temp-home.js';
import { REPO_ROOT } from '../support/todo-sandbox.js';

const SLOW = 30_000;
const tree = (dir: string): string[] => readdirSync(dir, { recursive: true }).map(String).sort();

afterEach(() => {
  cleanupTempHomes();
  cleanupSkillFlow();
});

describe('installing the front-door skill', () => {
  test('install writes one skill file and nothing else', () => {
    const target = makeTempHome('factory-skills-');

    const result = installSkill({ skillsDir: target });

    expect(result).toEqual({ path: join(target, 'factory', 'SKILL.md'), written: true });
    expect(tree(target)).toEqual(['factory', 'factory/SKILL.md']);
    expect(readFileSync(result.path, 'utf8')).toBe(readFileSync(join(REPO_ROOT, 'skills', 'factory', 'SKILL.md'), 'utf8'));
  });

  test('a second install is idempotent', () => {
    const target = makeTempHome('factory-skills-');
    const first = installSkill({ skillsDir: target });
    const text = readFileSync(first.path, 'utf8');

    const second = installSkill({ skillsDir: target });

    expect(second).toEqual({ path: join(target, 'factory', 'SKILL.md'), written: false });
    expect(tree(target)).toEqual(['factory', 'factory/SKILL.md']);
    expect(readFileSync(second.path, 'utf8')).toBe(text);
  });

  test('a relative skills folder is refused', () => {
    expect(() => installSkill({ skillsDir: 'skills' })).toThrow('The skills folder "skills" is not an absolute path.');
  });

  test(
    'the install and a skill-driven plan leave the work repo unchanged',
    async () => {
      const target = makeTempHome('factory-skills-');
      installSkill({ skillsDir: target });

      const driven = await driveTicket('client');

      expect(driven.plan.exitCode).toBe(0);
      expect(driven.after).toEqual(driven.before);
      expect(driven.after.status).toBe('');
      expect(tree(target)).toEqual(['factory', 'factory/SKILL.md']);
    },
    SLOW,
  );
});
