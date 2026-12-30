import { worktreeDiff } from '../../src/worktree/diff.js';

// Takes the patch of one worktree many times, as the `factory` command of one run does, and prints each different one.
const [worktree = '', baseCommit = '', tempDir = ''] = process.argv.slice(2);
const patches = new Set<string>();
for (let round = 0; round < 15; round++) patches.add(worktreeDiff({ env: process.env, worktree, baseCommit, tempDir }));
process.stdout.write(JSON.stringify([...patches]));
