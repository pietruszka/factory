import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/inspect/run-list.browser.test.ts', 'test/inspect/live-run.browser.test.ts'],
    setupFiles: ['test/setup/real-home.ts', 'test/setup/network-block.ts'],
    pool: 'forks',
    maxWorkers: 2,
  },
});
