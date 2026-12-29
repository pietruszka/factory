import type { ChildProcess } from 'node:child_process';

const live = new Set<number>();

/** Remembers a detached child, which leads its own process group, until it has exited and its pipes are closed. */
export function trackGroup(child: ChildProcess): void {
  const { pid } = child;
  if (pid === undefined) return;
  live.add(pid);
  child.once('close', () => live.delete(pid));
}

/** SIGKILLs every process group this process started that is still open. */
export function killLiveGroups(): void {
  for (const pid of live) {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      // The group is already gone.
    }
  }
}
