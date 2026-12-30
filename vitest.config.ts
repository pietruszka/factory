import { vanillaExtractPlugin } from '@vanilla-extract/vite-plugin';
import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [vanillaExtractPlugin()],
  test: {
    // Build output, other worktrees of this repo and the to-do sample's own pack inputs (it has its own tests) are never test sources.
    exclude: [...configDefaults.exclude, 'dist/**', '.claude/**', 'scripts/sandbox/todo-app/**', 'test/inspect/run-list.browser.test.ts', 'test/inspect/live-run.browser.test.ts'],
    setupFiles: ['test/setup/real-home.ts', 'test/setup/network-block.ts'],
    // Vitest 5 has no min forks; maxWorkers is the cap (poolOptions was removed in Vitest 4).
    pool: 'forks',
    maxWorkers: 2,
  },
});
