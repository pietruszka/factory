import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { resolveUserHome } from '../src/platform/path-helpers.js';
import { installSkill } from '../src/skill/install.js';

export interface InstallScriptOptions {
  env: NodeJS.ProcessEnv;
  /** The arguments after the script name: an optional absolute skills folder. */
  argv: string[];
  stdout: (text: string) => void;
}

/** `npm run skill:install [-- <folder>]`: puts the front-door skill in a client's global skills folder. Returns the exit code. */
export function runInstall({ env, argv, stdout }: InstallScriptOptions): number {
  const skillsDir = argv[0] ?? join(resolveUserHome(env), '.agents', 'skills');
  const installed = installSkill({ skillsDir });
  stdout(`${installed.written ? 'Installed' : 'Already up to date:'} ${installed.path}\n`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = runInstall({ env: process.env, argv: process.argv.slice(2), stdout: (text) => process.stdout.write(text) });
}
