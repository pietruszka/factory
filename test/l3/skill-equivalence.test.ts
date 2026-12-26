import { afterEach, describe, expect, test } from 'vitest';

import { cleanupSkillFlow, driveReview, driveTicket } from '../support/skill-flow.js';

const SLOW = 30_000;

afterEach(cleanupSkillFlow);

describe('the CLI path and the client path', () => {
  test(
    'the CLI path and the client path record the same run',
    async () => {
      const viaCli = await driveTicket('cli');
      const viaClient = await driveTicket('client');

      expect([viaCli.plan.exitCode, viaCli.approve.exitCode]).toEqual([0, 0]);
      expect([viaClient.plan.exitCode, viaClient.approve.exitCode]).toEqual([0, 0]);
      expect(viaClient.record).toEqual(viaCli.record);
      expect(viaCli.clients).toEqual(['cli']);
      expect(viaClient.clients).toEqual(['opencode']);
      expect(viaClient.record.runs).toMatchObject([{ ticket: 'FE-123', flow: 'A', tier: 'T1', status: 'awaiting_approval' }]);
      expect(viaClient.record.route).toMatchObject([
        { flow: 'A', tier: 'T1', decision: 'accept', rule: 'default:A+tier:T1', next: 'factory approve FE-123' },
      ]);
      expect(viaClient.record.types).toContain('route');
    },
    SLOW,
  );

  test(
    'a flow E bug records the same run on both paths',
    async () => {
      const viaCli = await driveTicket('cli', 'E');
      const viaClient = await driveTicket('client', 'E');

      expect([viaCli.plan.exitCode, viaCli.approve.exitCode]).toEqual([0, 0]);
      expect([viaClient.plan.exitCode, viaClient.approve.exitCode]).toEqual([0, 0]);
      expect(viaClient.record).toEqual(viaCli.record);
      expect([viaCli.clients, viaClient.clients]).toEqual([['cli'], ['opencode']]);
      expect(viaClient.record.runs).toMatchObject([{ ticket: 'FE-123', flow: 'E', tier: 'T1', status: 'awaiting_approval' }]);
    },
    SLOW,
  );

  test(
    'a flow F review records the same run on both paths and only reads the pull request',
    async () => {
      const viaCli = await driveReview('cli');
      const viaClient = await driveReview('client');

      expect(viaCli.review.exitCode, viaCli.review.stderr).toBe(0);
      expect(viaClient.review.exitCode, viaClient.review.stdout).toBe(0);
      expect(viaClient.record).toEqual(viaCli.record);
      expect(viaClient.record.runs).toMatchObject([{ flow: 'F', status: 'passed' }]);
      expect([viaCli.hostCalls, viaClient.hostCalls]).toEqual([['fetchPullRequest'], ['fetchPullRequest']]);
    },
    SLOW,
  );
});
