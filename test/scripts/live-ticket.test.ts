import { describe, expect, test } from 'vitest';

import { liveTicketCheck } from '../../scripts/live-ticket.js';
import type { RunCommand } from '../../src/ports/run-command.js';

const run: RunCommand = () => {
  throw new Error('started');
};

describe('the opt-in live ticket check', () => {
  test('refuses without FACTORY_LIVE=1 and starts nothing', async () => {
    const printed: string[] = [];

    await expect(liveTicketCheck({ env: {}, run, stdout: (text) => printed.push(text) })).rejects.toThrow(
      'FACTORY_LIVE=1 is required for live runs.',
    );
    expect(printed).toEqual([]);
  });

  test('refuses without a ticket key and starts nothing', async () => {
    const printed: string[] = [];

    await expect(
      liveTicketCheck({ env: { FACTORY_LIVE: '1' }, run, stdout: (text) => printed.push(text) }),
    ).rejects.toThrow('Set FACTORY_LIVE_TICKET to one Jira key.');
    expect(printed).toEqual([]);
  });
});
