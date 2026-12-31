import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import { loadConfig } from '../../src/config/load.js';
import type { EventPayload } from '../../src/event-log/payloads.js';
import { createRecordingCodeHost } from '../../src/ports/code-host.js';
import { runOpeningPr } from '../../src/run/opening-pr.js';
import { createWorktree } from '../../src/worktree/create.js';
import { readyForPr } from '../support/resume.js';
import { cleanupRunStateTest, injectApproval, runStateFixture } from '../support/run-state.js';

afterEach(cleanupRunStateTest);

/** A flow A run in `opening_pr` whose review approved, with these `explorer` events and later reviews, oldest first. */
function arrange(...events: Array<EventPayload<'explorer'> | 'review'>) {
  const state = runStateFixture();
  readyForPr(state);
  createWorktree(state.fx.options());
  writeFileSync(join(state.worktree, 'src', 'app.ts'), 'export const app = 2;\n');
  const folder = join(state.runFolder, 'runs', 'run-1');
  writeFileSync(join(folder, 'plan.md'), '# Plan\n\nExample plan.\n');
  const ticket = { key: 'FE-123', summary: 'Example summary', description: '', acceptanceCriteria: '', status: 'To Do', labels: [] };
  writeFileSync(join(folder, 'ticket.json'), JSON.stringify({ ticket, hash: { algorithm: 'sha256', digest: '0'.repeat(64) } }));
  injectApproval(state);
  writeFileSync(join(folder, 'evidence', 'diff.patch'), '');
  for (const event of ['review' as const, ...events]) {
    if (event === 'review') state.context.log.appendEvent({ run_id: 'run-1', type: 'review', payload: { verdict: 'approve', outcome: 'approve', problems: [] } });
    else state.context.log.appendEvent({ run_id: 'run-1', type: 'explorer', payload: event });
  }
  state.arrange('opening_pr');
  const codeHost = createRecordingCodeHost({});
  codeHost.allow('push');
  codeHost.allow('openDraftPr');
  const { config } = loadConfig({ env: state.fx.sb.env, repoPath: state.fx.repo.path });
  const checks = ['criterion 1', 'shows a | b\nand c', 'criterion 3'].map((manual, index) => ({ ac: index + 1, manual }));

  return { state, codeHost, open: () => runOpeningPr(state.run, { config, checkout: state.fx.repo.path, codeHost, plan: { checks, parts: [] } }) };
}

/** The body of the draft that such a run opens. */
async function draftBody(...events: Array<EventPayload<'explorer'> | 'review'>): Promise<string> {
  const { state, codeHost, open } = arrange(...events);

  await open();

  expect(state.status()).toBe('passed');
  const draft = codeHost.calls.find((call) => call.method === 'openDraftPr');
  return (draft?.args as { body: string } | undefined)?.body ?? '';
}

/** The explorer cell of each criterion row. */
const cells = (body: string): string[] => [...body.matchAll(/^\| \d \|.*\| ([^|]*) \|$/gm)].map((row) => row[1] ?? '');

const verdicts: EventPayload<'explorer'>['verdicts'] = [
  { ac: 1, verdict: 'seen', note: 'the item is listed' },
  { ac: 2, verdict: 'broken', note: 'the count stays 0' },
  { ac: 3, verdict: 'not checkable', note: '' },
];

describe('the explorer in the draft pull request', () => {
  test('shows one verdict per criterion, warns about a broken one first, and names the evidence by local path', async () => {
    const body = await draftBody({ verdicts, evidence: ['explore/steps.json', 'explore/trace.zip', 'explore/video.webm'] });

    expect(body).toContain('| ac | check | verifier | review | explorer |');
    expect(cells(body)).toEqual(['seen: `the item is listed`', 'broken: `the count stays 0`', 'not checkable']);
    // Without the escape GitHub drops the last cell, and the review's verdict takes its place.
    expect(body).toMatch(/^\| 2 \| .*shows a \\\| b and c \| missing \| missing \| broken: `the count stays 0` \|$/m);
    expect(body).toMatch(/^# FE-123\n\n> \[!WARNING\]\n> The explorer saw ac-2 broken in the running app\. The run did not stop for it\.\n\n/);
    expect(body).toContain('- `runs/run-1/explore/steps.json`\n- `runs/run-1/explore/trace.zip`\n- `runs/run-1/explore/video.webm`\n');
  });

  test('names only the files that were recorded, and warns about nothing when no criterion is broken', async () => {
    const body = await draftBody({ verdicts: [{ ac: 1, verdict: 'not seen', note: 'limit reached' }], evidence: ['explore/steps.json'] });

    expect(body).toContain('- `runs/run-1/explore/steps.json`\n\n## Review');
    expect(body).not.toMatch(/video|trace|WARNING/);
  });

  test('says why the latest check was skipped, and shows nothing of an earlier one', async () => {
    const body = await draftBody({ verdicts, evidence: ['explore/steps.json'] }, { verdicts: [], skipped: 'The repo config has no ui block.' });

    expect(cells(body)).toEqual(['skipped', 'skipped', 'skipped']);
    expect(body).toContain('## Explorer\n\nSkipped: The repo config has no ui block.\n');
    expect(body).not.toMatch(/broken|WARNING|steps\.json/);
  });

  test('says that there is no result for a run without one', async () => {
    const body = await draftBody();

    expect(cells(body)).toEqual(['no result', 'no result', 'no result']);
    expect(body).toContain('## Explorer\n\nThis run has no explorer result.\n');
  });

  test('shows nothing of a check from before the last review', async () => {
    const body = await draftBody({ verdicts }, 'review');

    expect(cells(body)).toEqual(['no result', 'no result', 'no result']);
    expect(body).not.toContain('WARNING');
  });

  test('keeps a note from the model inside its cell and as plain code', async () => {
    const note = 'a | b\n`c` @someone <img src=x> [d](https://example.test)';

    const body = await draftBody({ verdicts: [{ ac: 1, verdict: 'broken', note }] });

    expect(body).toContain("| 1 | criterion 1 | missing | missing | broken: `a ¦ b 'c' @someone <img src=x> [d](https://example.test)` |\n");
  });
});

test('a run abandoned during the push opens no pull request', async () => {
  const { state, codeHost, open } = arrange();
  const push = codeHost.push.bind(codeHost);
  codeHost.push = async (input) => {
    await push(input);
    state.run.transition('abandoned');
  };

  await expect(open()).rejects.toMatchObject({ code: 'run_killed' });

  expect(codeHost.calls.map((call) => call.method)).toEqual(['push']);
  expect(state.status()).toBe('abandoned');
});
