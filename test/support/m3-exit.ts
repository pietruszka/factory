import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { RunCliOptions } from '../../src/cli/main.js';
import { runDevInit } from '../../src/dev/dev-init.js';
import { openEventLogReadOnly } from '../../src/event-log/open.js';
import type { runFactory } from '../../scripts/live-m2-exit.js';
import { runCapture, type CliRun } from './cli-harness.js';

const KEYS = ['HOME', 'FACTORY_HOME', 'PATH'] as const;

/** A throwaway parent home for `runM3Pass`, and a `factory` that runs in this process with scripted commands. */
export function m3Box(commands: RunCliOptions['commands']) {
  const saved = KEYS.map((key) => [key, process.env[key]] as const);
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'factory-m3-')));
  const env: NodeJS.ProcessEnv = { HOME: root, FACTORY_HOME: join(root, 'home'), PATH: process.env.PATH };
  writeFileSync(join(root, '.gitconfig'), '[user]\n\tname = example-dev\n\temail = dev@example.test\n');
  runDevInit(join(root, 'home'), env);
  const runs: CliRun[] = [];
  const factory: typeof runFactory = async (args, cwd, passEnv) => {
    for (const key of KEYS) process.env[key] = passEnv[key];
    const ran = await runCapture([...args], { cwd, commands });
    runs.push(ran);
    return { exitCode: ran.exitCode, stderr: ran.stderr || ran.stdout };
  };
  return {
    root,
    env,
    /** Every command so far, in order. */
    runs,
    factory,
    /** Rows of the event log of the pass that ran last. */
    query: (sql: string): Array<Record<string, unknown>> => {
      const reader = openEventLogReadOnly({ env: process.env });
      try {
        return reader.query(sql);
      } finally {
        reader.close();
      }
    },
    restore: () => {
      for (const [key, value] of saved) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    },
    remove: () => rmSync(root, { recursive: true, force: true }),
  };
}
