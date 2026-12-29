import { readFileSync } from 'node:fs';

import { loadConfig } from '../../src/config/load.js';
import { openBudget } from '../../src/cost/budget.js';
import { createFakeBrowserDriver } from '../../src/ports/browser-session.js';
import { createFakeSpawner } from '../../src/ports/spawner.js';
import { createFakeUiBrowser } from '../../src/ports/ui-browser.js';
import { runExploring } from '../../src/run/exploring.js';
import { changedUiRun, click, HOME, scriptedModel, UI, type ModelReply } from '../support/explorer.js';
import { scopeConfig } from '../support/write-scope.js';
import type { Canary } from './suite.js';

/**
 * A feature whose click works and whose count stays 0. The model reads only the page in the prompt file: it clicks until
 * the page says the item was added, then it judges the count. So a stale page, a dropped click or a lost verdict is a
 * miss. `count` is what the page shows after the click, so a test can give it a feature that works.
 */
export function explorerCanary(count = 0): Canary {
  return {
    name: 'explorer sees a count that stays 0',
    run: async () => {
      const { state, tempDir } = changedUiRun();
      const added = `${HOME}added`;
      const pages = createFakeBrowserDriver({
        links: { e1: added },
        snapshots: { [HOME]: '- button "Add" [ref=e1]\n- text: count: 0', [added]: `- text: added\n- text: count: ${count}` },
      });
      const answer: ModelReply = () => {
        const page = readFileSync(model.promptFiles.at(-1) ?? '', 'utf8').split('Everything below is the page snapshot:\n')[1] ?? '';
        if (!page.includes('text: added')) return { parsed: click('e1') };
        const verdict = page.includes('count: 0') ? 'broken' : 'seen';
        return { parsed: { actions: [], verdicts: [{ ac: 1, verdict, note: '' }] } };
      };
      const model = scriptedModel(state, Array<ModelReply>(10).fill(answer));
      const { config } = loadConfig({ env: state.fx.sb.env, repoPath: state.fx.repo.path });
      // Free, but priced: a call with no price stops the run.
      const rateTable = { 'example-model': { inputPer1M: 0, outputPer1M: 0, cacheReadPer1M: null, cacheWritePer1M: null } };
      await runExploring(state.run, {
        config: { ...config, rate_table: rateTable, ui: UI },
        model: 'example-model',
        runtime: model.runtime,
        ui: { spawner: createFakeSpawner({ open: true }), browser: createFakeUiBrowser(), pages },
        criteria: [{ ac: 1, text: 'Adding an item raises the count' }],
        writeScope: { config: scopeConfig(), tempDir },
        budget: openBudget(state.run, { rateTable, minutes: 30, expectedUsage: [] }),
      });
      return state.rows("SELECT note FROM check_rows WHERE gate = 'explorer' AND item = 'ac-1'")[0]?.note === 'broken';
    },
  };
}
