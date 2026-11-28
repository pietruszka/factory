import { describe, expect, test } from 'vitest';

import { FactoryError } from '../../src/platform/errors.js';
import { assertTicketUnchanged } from '../../src/run-folder/intake.js';

const UNCHANGED_DIGEST = '681db3c98a256778211c5b3f18336dfc4f182b05ebd573df3040f4282a1a2ac5';

const FIXTURE = {
  key: 'FE-123',
  summary: 'Example summary',
  description: 'Example description.',
  acceptanceCriteria: 'Given a run folder, intake writes ticket.json.',
  status: 'To Do',
  labels: ['flow-a'],
};

const SNAPSHOT = {
  ticket: FIXTURE,
  hash: { algorithm: 'sha256', digest: UNCHANGED_DIGEST },
};

describe('assertTicketUnchanged', () => {
  test('a current ticket whose counted fields match the stored digest does not throw', () => {
    expect(() => assertTicketUnchanged(SNAPSHOT, FIXTURE)).not.toThrow();
  });

  test('a change to a counted field is refused and tells the user to re-plan with factory plan FE-123', () => {
    const ticket = { ...FIXTURE, summary: 'Changed summary' };

    try {
      assertTicketUnchanged(SNAPSHOT, ticket);
      expect.fail('expected a FactoryError refusal');
    } catch (error) {
      expect(error).toBeInstanceOf(FactoryError);
      const refusal = error as FactoryError;
      expect(refusal.code).toBe('ticket_changed');
      expect(refusal.exitCode).toBe(2);
      expect(refusal.where).toBe('ticket.json');
      expect(refusal.message).toBe('Ticket changed since the snapshot. Re-plan with factory plan FE-123.');
      expect(refusal.next).toBe('Re-plan with factory plan FE-123.');
      expect(refusal.nextCommand).toBe('factory plan FE-123');
    }
  });

  test('a change only to a field outside the counted set does not throw', () => {
    const ticket = { ...FIXTURE, labels: ['m2'] };
    expect(() => assertTicketUnchanged(SNAPSHOT, ticket)).not.toThrow();
  });
});
