// PostToolUse hook: lint the file Claude just edited. Exit 2 shows stderr to Claude.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = process.env.CLAUDE_PROJECT_DIR;
const file = relative(root, JSON.parse(readFileSync(0, 'utf8')).tool_input?.file_path ?? '');
const oxlint = join(root, 'node_modules', '.bin', 'oxlint');

// The same folders as `npm run lint`.
if (/^(src|test|scripts|ui)[\\/].*\.tsx?$/.test(file) && existsSync(join(root, file)) && existsSync(oxlint)) {
  const { status, stdout, stderr } = spawnSync(oxlint, ['-c', 'oxlint.config.ts', file], { cwd: root, encoding: 'utf8' });
  if (status !== 0) {
    process.stderr.write(stdout + stderr);
    process.exitCode = 2;
  }
}
