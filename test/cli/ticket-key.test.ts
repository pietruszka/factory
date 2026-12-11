import { existsSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { createPlanCommand } from '../../src/cli/plan.js';
import { createRecordingTicketSource } from '../../src/ports/ticket-source.js';
import { parseEnvelope, runCapture } from '../support/cli-harness.js';
import { cleanupEventLogTest, eventLogSandbox, type EventLogSandbox } from '../support/event-log.js';

const messageFor = (ticket: string): string => `The ticket "${ticket}" is not a Jira work item key such as FE-123.`;

const nextFor = (example: string): string => `Pass the ticket key, for example \`${example}\`.`;

const COMMANDS: readonly (readonly [string, readonly string[], string])[] = [
  ['plan', ['plan', 'fe-123', '--json'], 'factory plan FE-123'],
  ['run', ['run', 'fe-123', '--json'], 'factory run FE-123'],
  ['approve', ['approve', 'fe-123', '--json'], 'factory approve FE-123'],
  ['resume', ['resume', 'fe-123', '--json'], 'factory resume FE-123'],
  ['kill', ['kill', 'fe-123', '--json'], 'factory kill FE-123'],
  ['abandon', ['abandon', 'fe-123', '--json'], 'factory abandon FE-123'],
  ['outcome', ['outcome', 'fe-123', 'accepted', '--json'], 'factory outcome FE-123 accepted'],
  ['dev-approve', ['dev-approve', 'fe-123', '--json'], 'factory dev-approve FE-123'],
  ['status', ['status', 'fe-123', '--json'], 'factory status FE-123'],
];

const REFUSED: readonly string[] = ['F-1', 'FE-', 'FE-12a', 'FE-123/x', '..', ''];

describe('a ticket key is checked once, as a Jira key', () => {
  let sb: EventLogSandbox;
  let previousFactoryHome: string | undefined;

  beforeEach(() => {
    previousFactoryHome = process.env.FACTORY_HOME;
    sb = eventLogSandbox();
    process.env.HOME = sb.tmp;
    process.env.FACTORY_HOME = sb.home;
  });

  afterEach(() => {
    if (previousFactoryHome === undefined) delete process.env.FACTORY_HOME;
    else process.env.FACTORY_HOME = previousFactoryHome;
    cleanupEventLogTest();
  });

  function untouched(): void {
    expect(existsSync(sb.home)).toBe(false);
    expect(existsSync(sb.dbPath)).toBe(false);
  }

  test.each(COMMANDS)('factory %s fe-123 is ticket_invalid and writes nothing', async (command, argv, example) => {
    const source = createRecordingTicketSource({ tickets: {} });
    const run = await runCapture([...argv], {
      cwd: sb.tmp,
      commands: command === 'plan' ? { plan: createPlanCommand({ source }) } : undefined,
    });

    const envelope = parseEnvelope(run);
    expect(run.exitCode, run.stderr).toBe(2);
    expect(envelope.ok).toBe(false);
    expect(envelope.exit_code).toBe(2);
    expect(envelope.next_command).toBeNull();
    expect(envelope.errors).toEqual([
      { code: 'ticket_invalid', message: messageFor('fe-123'), where: 'ticket', next: nextFor(example) },
    ]);
    untouched();
    if (command === 'plan') expect(source.calls).toEqual([]);
  });

  test.each(REFUSED)('factory kill %j is ticket_invalid and writes nothing', async (key) => {
    const run = await runCapture(['kill', key, '--json'], { cwd: sb.tmp });

    const envelope = parseEnvelope(run);
    expect(run.exitCode, run.stderr).toBe(2);
    expect(envelope.ok).toBe(false);
    expect(envelope.exit_code).toBe(2);
    expect(envelope.next_command).toBeNull();
    expect(envelope.errors).toEqual([
      { code: 'ticket_invalid', message: messageFor(key), where: 'ticket', next: nextFor('factory kill FE-123') },
    ]);
    untouched();
  });

  test.each([
    ['FE-123', 'No runs of FE-123 recorded.'],
    ['PROJ_2-45', 'No runs of PROJ_2-45 recorded.'],
  ] as const)('factory status %s is a Jira key and writes nothing', async (key, message) => {
    const run = await runCapture(['status', key, '--json'], { cwd: sb.tmp });

    const envelope = parseEnvelope(run);
    expect(run.exitCode, run.stderr).toBe(0);
    expect(envelope.message).toBe(message);
    expect(envelope.data).toEqual({ schema_version: 1, rows: [] });
    untouched();
  });

  test('factory status with no ticket lists every run and writes nothing', async () => {
    const run = await runCapture(['status', '--json'], { cwd: sb.tmp });

    const envelope = parseEnvelope(run);
    expect(run.exitCode, run.stderr).toBe(0);
    expect(envelope.message).toBe('No runs recorded.');
    expect(envelope.data).toEqual({ schema_version: 1, rows: [] });
    untouched();
  });
});
