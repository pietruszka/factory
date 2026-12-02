import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { refused } from '../platform/errors.js';

interface InstallSkillOptions {
  /** The folder a client loads global skills from. Must be absolute. The skill goes in `<skillsDir>/factory/SKILL.md`. */
  skillsDir: string;
}

interface InstalledSkill {
  path: string;
  /** False when the same text was already there, so nothing was written. */
  written: boolean;
}

const SKILL_SOURCE = join('skills', 'factory', 'SKILL.md');

/** Finds the skill in the repo, walking up from this file so the source and the built layout both work. */
function skillSourcePath(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  while (!existsSync(join(dir, SKILL_SOURCE))) {
    const parent = dirname(dir);
    if (parent === dir) throw new Error('skills/factory/SKILL.md not found');
    dir = parent;
  }
  return join(dir, SKILL_SOURCE);
}

/** Copies the front-door skill to `<skillsDir>/factory/SKILL.md`. The only path it writes. A second call with the same text writes nothing. */
export function installSkill({ skillsDir }: InstallSkillOptions): InstalledSkill {
  if (!isAbsolute(skillsDir)) {
    throw refused({
      code: 'skills_dir_invalid',
      message: `The skills folder "${skillsDir}" is not an absolute path.`,
      where: 'skillsDir',
      next: 'Pass an absolute folder, for example the global skills folder of your client.',
    });
  }
  const text = readFileSync(skillSourcePath(), 'utf8');
  const path = join(skillsDir, 'factory', 'SKILL.md');
  if (existsSync(path) && readFileSync(path, 'utf8') === text) return { path, written: false };
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return { path, written: true };
}
