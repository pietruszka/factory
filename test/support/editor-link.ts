import { screen } from '@testing-library/react';

/** The run folder and worktree of `run_0001` in the editor-link tests. The space and `#` check the encoding. */
export const RUN_FOLDER = '/tmp/factory home/runs/example-frontend/FE-123/runs/run_0001';
export const RUN_URI = 'vscode://file/tmp/factory%20home/runs/example-frontend/FE-123/runs/run_0001';
export const WORKTREE = { path: '/tmp/cache/worktrees/example#frontend/run_0001', mode: 'linked' as const, removed: false, exists: true };
export const WORKTREE_URI = 'vscode://file/tmp/cache/worktrees/example%23frontend/run_0001';

/** The link target inside `data-testid={id}`, or null when it holds plain text. */
export function linkIn(id: string): string | null {
  return screen.getByTestId(id).querySelector('a')?.getAttribute('href') ?? null;
}
