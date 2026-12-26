import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';

import { FactoryError } from '../../src/platform/errors.js';
import { parseTicketKey } from '../../src/platform/ticket-key.js';
import { createAcliTicketSource } from '../../src/ports/acli-ticket-source.js';
import type { RunCommand } from '../../src/ports/run-command.js';

const VIEW_FIXTURE = readFileSync(join(import.meta.dirname, '..', 'fixtures', 'acli', 'fe-123-view.json'), 'utf8');
const KEY = parseTicketKey('FE-123', 'factory plan FE-123');

const AUTH_ARGS = ['jira', 'auth', 'status'];
const VIEW_ARGS = ['jira', 'workitem', 'view', 'FE-123', '--json', '--fields', 'key,summary,status,description,labels,issuelinks'];

type Reply = { stdout: string; exitCode: number };

/** Local fake runner: records each call and answers from a script. Throws when the script is empty. */
function scriptedRun(replies: Reply[]): { run: RunCommand; calls: Array<[string, readonly string[]]> } {
  const calls: Array<[string, readonly string[]]> = [];
  const run: RunCommand = (command, args) => {
    calls.push([command, [...args]]);
    const reply = replies.shift();
    if (!reply) {
      throw new Error('unexpected command');
    }
    return Promise.resolve(reply);
  };
  return { run, calls };
}

function viewBody(fields: Record<string, unknown>): string {
  return JSON.stringify({ key: 'FE-123', fields: { summary: 'Example summary', status: { name: 'To Do' }, ...fields } });
}

async function refusal(promise: Promise<unknown>): Promise<FactoryError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(FactoryError);
    return error as FactoryError;
  }
  throw new Error('expected a FactoryError refusal');
}

function fields(error: FactoryError) {
  return {
    code: error.code,
    message: error.message,
    where: error.where,
    next: error.next,
    exitCode: error.exitCode,
    nextCommand: error.nextCommand,
  };
}

describe('acli ticket source: mapping', () => {
  test('maps the recorded view JSON onto a ticket with two fixed acli calls', async () => {
    const { run, calls } = scriptedRun([
      { stdout: '', exitCode: 0 },
      { stdout: VIEW_FIXTURE, exitCode: 0 },
    ]);

    const ticket = await createAcliTicketSource({ run }).fetchTicket(KEY);

    expect(ticket).toEqual({
      key: 'FE-123',
      summary: 'Example summary',
      description: 'Example description.\n\n## Acceptance criteria\n\n* Example criterion.\n* Another criterion.',
      acceptanceCriteria: '* Example criterion.\n* Another criterion.',
      status: 'To Do',
      labels: ['example-label'],
      links: ['FE-456'],
    });
    expect(Object.keys(ticket)).toEqual(['key', 'summary', 'description', 'acceptanceCriteria', 'status', 'labels', 'links']);
    expect(calls).toEqual([
      ['acli', AUTH_ARGS],
      ['acli', VIEW_ARGS],
    ]);
  });

  test('URLs that nodeText drops, smart links and link marks, are kept in links', async () => {
    const description = {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'inlineCard', attrs: { url: 'https://github.com/acme/web/pull/1' } },
            { type: 'text', text: 'the API', marks: [{ type: 'link', attrs: { href: 'https://github.com/acme/api' } }] },
          ],
        },
      ],
    };
    const { run } = scriptedRun([
      { stdout: '', exitCode: 0 },
      { stdout: viewBody({ description }), exitCode: 0 },
    ]);

    const ticket = await createAcliTicketSource({ run }).fetchTicket(KEY);

    expect(ticket.description).toBe('the API');
    expect(ticket.links).toEqual(['https://github.com/acme/web/pull/1', 'https://github.com/acme/api']);
  });

  test('a string description stays as it is and its criteria come from the heading', async () => {
    const { run, calls } = scriptedRun([
      { stdout: '', exitCode: 0 },
      { stdout: viewBody({ description: 'Line one.\n\n## Acceptance criteria\n\n* Example criterion.\n' }), exitCode: 0 },
    ]);

    const ticket = await createAcliTicketSource({ run }).fetchTicket(KEY);

    expect(ticket).toEqual({
      key: 'FE-123',
      summary: 'Example summary',
      description: 'Line one.\n\n## Acceptance criteria\n\n* Example criterion.\n',
      acceptanceCriteria: '* Example criterion.',
      status: 'To Do',
    });
    expect(calls).toEqual([
      ['acli', AUTH_ARGS],
      ['acli', VIEW_ARGS],
    ]);
  });

  test('a null description gives empty description and criteria, and no labels or links', async () => {
    const { run, calls } = scriptedRun([
      { stdout: '', exitCode: 0 },
      { stdout: viewBody({ description: null }), exitCode: 0 },
    ]);

    const ticket = await createAcliTicketSource({ run }).fetchTicket(KEY);

    expect(ticket).toEqual({
      key: 'FE-123',
      summary: 'Example summary',
      description: '',
      acceptanceCriteria: '',
      status: 'To Do',
    });
    expect(calls).toEqual([
      ['acli', AUTH_ARGS],
      ['acli', VIEW_ARGS],
    ]);
  });
});

describe('acli ticket source: refusals', () => {
  test('acli that cannot start is ticket_source_missing and view is not run', async () => {
    const { run, calls } = scriptedRun([{ stdout: '', exitCode: 127 }]);

    const error = await refusal(createAcliTicketSource({ run }).fetchTicket(KEY));

    expect(fields(error)).toEqual({
      code: 'ticket_source_missing',
      message: 'acli is not installed, so factory cannot read the ticket.',
      where: 'acli',
      next: 'Install acli, then run factory plan again.',
      exitCode: 2,
      nextCommand: undefined,
    });
    expect(calls).toEqual([['acli', AUTH_ARGS]]);
  });

  test('a failed auth status is ticket_source_unauthenticated and view is not run', async () => {
    const { run, calls } = scriptedRun([{ stdout: '', exitCode: 1 }]);

    const error = await refusal(createAcliTicketSource({ run }).fetchTicket(KEY));

    expect(fields(error)).toEqual({
      code: 'ticket_source_unauthenticated',
      message: 'acli is not signed in to Jira, so factory cannot read FE-123.',
      where: 'acli',
      next: 'Run `acli jira auth login` yourself, then run factory plan again.',
      exitCode: 2,
      nextCommand: undefined,
    });
    expect(calls).toEqual([['acli', AUTH_ARGS]]);
  });

  test('a failed view is ticket_not_found', async () => {
    const { run, calls } = scriptedRun([
      { stdout: '', exitCode: 0 },
      { stdout: '', exitCode: 1 },
    ]);

    const error = await refusal(createAcliTicketSource({ run }).fetchTicket(KEY));

    expect(fields(error)).toEqual({
      code: 'ticket_not_found',
      message: 'Could not read FE-123. Check the key and your access.',
      where: 'ticket',
      next: 'Check the key and your access, then run `factory plan FE-123` again.',
      exitCode: 2,
      nextCommand: 'factory plan FE-123',
    });
    expect(calls).toEqual([
      ['acli', AUTH_ARGS],
      ['acli', VIEW_ARGS],
    ]);
  });

  const unreadable = {
    code: 'ticket_unreadable',
    message: 'The ticket FE-123 could not be read from the acli response.',
    where: 'ticket',
    next: 'Check that acli can show FE-123, then run `factory plan FE-123` again.',
    exitCode: 2,
    nextCommand: 'factory plan FE-123',
  };

  test('view output that is not JSON is ticket_unreadable', async () => {
    const { run } = scriptedRun([
      { stdout: '', exitCode: 0 },
      { stdout: 'not-json', exitCode: 0 },
    ]);

    const error = await refusal(createAcliTicketSource({ run }).fetchTicket(KEY));

    expect(fields(error)).toEqual(unreadable);
  });

  test('view JSON without a summary is ticket_unreadable', async () => {
    const { run } = scriptedRun([
      { stdout: '', exitCode: 0 },
      { stdout: '{"key":"FE-123","fields":{"status":{"name":"To Do"}}}', exitCode: 0 },
    ]);

    const error = await refusal(createAcliTicketSource({ run }).fetchTicket(KEY));

    expect(fields(error)).toEqual(unreadable);
  });

  test('view JSON whose description is a number is ticket_unreadable', async () => {
    const { run } = scriptedRun([
      { stdout: '', exitCode: 0 },
      { stdout: '{"key":"FE-123","fields":{"summary":"S","status":{"name":"To Do"},"description":1}}', exitCode: 0 },
    ]);

    const error = await refusal(createAcliTicketSource({ run }).fetchTicket(KEY));

    expect(fields(error)).toEqual(unreadable);
  });
});
