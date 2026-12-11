import { z } from 'zod';

import { refused } from './errors.js';

const KEY = /^[A-Z][A-Z0-9_]+-\d+$/; // shortcut: one-letter project keys are refused; widen the regex when a real key is refused.

const ticketKeySchema = z.string().brand<'TicketKey'>();

/** A Jira work item key. A plain string everywhere it is stored. */
export type TicketKey = z.infer<typeof ticketKeySchema>;

function isTicketKey(value: string): value is TicketKey {
  return KEY.test(value);
}

/** Refuses (exit 2, `ticket_invalid`) when `value` is not a Jira key. `example` is the command in `next`. */
export function parseTicketKey(value: string, example: string): TicketKey {
  if (!isTicketKey(value)) {
    throw refused({
      code: 'ticket_invalid',
      message: `The ticket "${value}" is not a Jira work item key such as FE-123.`,
      where: 'ticket',
      next: `Pass the ticket key, for example \`${example}\`.`,
    });
  }
  return value;
}
