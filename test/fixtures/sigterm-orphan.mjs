// A test process, not a model CLI: a worker with one child that ignores SIGTERM. It has no SIGTERM
// handler, so SIGTERM ends it and the child is reparented. The child stays in this process's group.
// argv[2] is the pid file the child writes. The safety exit keeps it from outliving a crashed test run.
import { spawn } from 'node:child_process';
import { join } from 'node:path';

spawn(process.execPath, [join(import.meta.dirname, 'sigterm-orphan-child.mjs'), process.argv[2]], { stdio: 'ignore' });
setTimeout(() => process.exit(0), 120_000);
setInterval(() => {}, 1_000);
