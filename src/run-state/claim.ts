import { readFileSync, rmSync, writeFileSync } from 'node:fs';

import { z } from 'zod';

import { refused } from '../platform/errors.js';
import { createPosixProcessTable, type ProcessTable } from '../ports/process-table.js';
import { FILE_MODE } from '../run-folder/files.js';
import { openRunFolder } from '../run-folder/folder.js';
import type { Run } from '../session/run.js';

const ownerSchema = z.object({ pid: z.number().int(), start_time: z.string() });

function readOwner(path: string): z.infer<typeof ownerSchema> | undefined {
  try {
    return ownerSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
  } catch {
    // Missing or damaged: nobody is known to work on the run.
    return undefined;
  }
}

/**
 * Records this factory process as the one that works on the run. Refuses as `run_in_use` while another factory process
 * that claimed it still lives. Nothing releases a claim: it ends with its process.
 */
export async function claimRun(run: Run, processTable: ProcessTable = createPosixProcessTable()): Promise<void> {
  const { repo, ticket, runId, context } = run;
  const { path } = openRunFolder(context.env, { repo, ticket }).run(runId).owner;
  const inUse = (pid?: number) =>
    refused({
      code: 'run_in_use',
      message: `Another factory command${pid === undefined ? '' : ` (pid ${pid})`} still works on run ${runId} of ${ticket}. Nothing was started.`,
      where: path,
      next: `Wait until it ends, or stop it with \`factory kill ${ticket}\`, then run this command again.`,
      nextCommand: `factory status ${ticket}`,
    });
  const owner = readOwner(path);
  if (owner?.pid === process.pid) return;
  if (owner !== undefined && (await processTable.stillMatches(owner.pid, owner.start_time))) throw inUse(owner.pid);
  const claim = JSON.stringify({ pid: process.pid, start_time: await processTable.startTime(process.pid) });
  // shortcut: two commands that replace the same dead claim within a millisecond can both pass; use a database row when that happens.
  rmSync(path, { force: true });
  try {
    writeFileSync(path, `${claim}\n`, { flag: 'wx', mode: FILE_MODE });
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'EEXIST') throw inUse();
    throw error;
  }
}
