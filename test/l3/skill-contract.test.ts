import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { z } from 'zod';

import { defaultCommands } from '../../src/cli/router.js';
import { parseEnvelope, type CliRun } from '../support/cli-harness.js';
import { cleanupSkillFlow, driveTicket } from '../support/skill-flow.js';
import { REPO_ROOT } from '../support/todo-sandbox.js';

const SLOW = 30_000;
const SKILL_PATH = join(REPO_ROOT, 'skills', 'factory', 'SKILL.md');
const DataSchema = z.record(z.string(), z.unknown());

interface SkillRow {
  phrase: string;
  command: string;
  fields: string[];
}

interface Available {
  [command: string]: string[];
}

const stripTicks = (cell: string): string => cell.replace(/^`|`$/g, '');

/** The table rows of SKILL.md as data: lines that start with a backticked phrase. */
function parseSkillTable(markdown: string): SkillRow[] {
  return markdown
    .split('\n')
    .filter((line) => line.startsWith('| `'))
    .map((line) => {
      const [phrase = '', command = '', fields = ''] = line.split('|').slice(1, 4).map((cell) => cell.trim());
      return { phrase: stripTicks(phrase), command: stripTicks(command), fields: [...fields.matchAll(/`([^`]+)`/g)].map((m) => m[1] ?? '') };
    });
}

const commandName = (row: SkillRow): string => row.command.split(' ')[1] ?? '';

/** The command for a spoken phrase, with the ticket filled in; undefined when no row matches. */
function commandFor(rows: SkillRow[], phrase: string, ticket: string): string | undefined {
  return rows.find((row) => row.phrase.replaceAll('<ticket>', ticket) === phrase)?.command.replaceAll('<ticket>', ticket);
}

/** `command.field` for every named field that is not in the output keys of that command (or, for commands not run, in the envelope keys). */
function missingFields(rows: SkillRow[], available: Available, envelope: string[]): string[] {
  return rows.flatMap((row) => {
    const known = available[commandName(row)] ?? envelope;
    return row.fields.filter((field) => !known.includes(field)).map((field) => `${commandName(row)}.${field}`);
  });
}

const keysOf = (run: CliRun): string[] => {
  const envelope = parseEnvelope(run);
  return [...Object.keys(envelope), ...Object.keys(DataSchema.parse(envelope.data))];
};

afterEach(cleanupSkillFlow);

describe('the front-door skill contract', () => {
  test('every command and flag the skill names is a registered CLI command', () => {
    const rows = parseSkillTable(readFileSync(SKILL_PATH, 'utf8'));

    expect(rows.map((row) => row.command.split(' ').slice(0, 2).join(' '))).toEqual([
      'factory plan',
      'factory revise',
      'factory approve',
      'factory status',
      'factory resume',
      'factory run',
      'factory review',
    ]);
    for (const row of rows) {
      expect(Object.hasOwn(defaultCommands, commandName(row))).toBe(true);
      const flags = Object.keys(defaultCommands[commandName(row)]?.options ?? {});
      for (const token of row.command.split(' ').filter((part) => part.startsWith('--'))) {
        expect(flags).toContain(token.slice(2));
      }
    }
  });

  test(
    'every --json field the skill names is in the real output of its command',
    async () => {
      const rows = parseSkillTable(readFileSync(SKILL_PATH, 'utf8'));
      const driven = await driveTicket('client');
      const available = { plan: keysOf(driven.plan), approve: keysOf(driven.approve), status: keysOf(driven.status) };
      const envelope = Object.keys(parseEnvelope(driven.plan));

      expect([driven.plan.exitCode, driven.approve.exitCode, driven.status.exitCode]).toEqual([0, 0, 0]);
      expect(missingFields(rows, available, envelope)).toEqual([]);
      expect(available.approve).toContain('plan_hash');
      expect(available.status).toContain('rows');
    },
    SLOW,
  );

  test('the field check reports a field that is not in the output', () => {
    const rows = [
      { phrase: 'x', command: 'factory plan <ticket>', fields: ['status', 'not_a_field'] },
      { phrase: 'y', command: 'factory resume <ticket>', fields: ['run_id'] },
    ];

    expect(missingFields(rows, { plan: ['status'] }, ['message'])).toEqual(['plan.not_a_field', 'resume.run_id']);
  });

  test('the phrase table maps work on FE-123 and approve to their commands', () => {
    const rows = parseSkillTable(readFileSync(SKILL_PATH, 'utf8'));

    expect(commandFor(rows, 'work on FE-123', 'FE-123')).toBe('factory plan FE-123');
    expect(commandFor(rows, 'approve', 'FE-123')).toBe('factory approve FE-123');
  });

  test('the skill says a review is never posted and how to leave cannot_reproduce', () => {
    const text = readFileSync(SKILL_PATH, 'utf8');

    expect(commandFor(parseSkillTable(text), 'review <PR>', 'FE-123')).toBe('factory review <PR>');
    expect(text).toContain('factory review');
    expect(text).toContain('A review is never posted by the factory.');
    expect(text).toContain('`cannot_reproduce` (exit code 1)');
  });

  test('the runbook lists cannot_reproduce with exit code 1 and its next action', () => {
    const runbook = readFileSync(join(REPO_ROOT, 'docs', 'agent-runbook.md'), 'utf8');

    expect(runbook).toContain(
      '| `cannot_reproduce` | exit code 1 | Add the exact steps, the data and the expected result to the ticket, then `factory plan <ticket> --replace`. |',
    );
  });

  test('the skill names the flow H refusals and the --mockup input', () => {
    const text = readFileSync(SKILL_PATH, 'utf8');

    for (const phrase of ['touches a path at T1 or T2', 'major version bump', 'runtime dependency', 'new package', '`--mockup <file>`']) {
      expect(text).toContain(phrase);
    }
  });

  test('the router decision order accepts flow H at T0', () => {
    const router = readFileSync(join(REPO_ROOT, 'docs', 'reference', 'router.md'), 'utf8');

    expect(router).toContain('10. Flow A or E at T0 or T1, or flow H at T0: accepted.');
    expect(router).not.toContain('flow H is not available');
  });

  test(
    'a flow H chore records the same run on the CLI and the client path',
    async () => {
      const viaCli = await driveTicket('cli', 'H');
      const viaClient = await driveTicket('client', 'H');

      expect([viaCli.plan.exitCode, viaCli.approve.exitCode]).toEqual([0, 0]);
      expect([viaClient.plan.exitCode, viaClient.approve.exitCode]).toEqual([0, 0]);
      expect(viaClient.record).toEqual(viaCli.record);
      expect(viaClient.record.runs).toMatchObject([{ ticket: 'FE-123', flow: 'H', tier: 'T0', status: 'awaiting_approval' }]);
      expect(viaClient.record.route).toMatchObject([
        { flow: 'H', tier: 'T0', decision: 'accept', rule: 'label:chore+tier:T0', next: 'factory approve FE-123' },
      ]);
    },
    SLOW,
  );

  test('the skill carries the relay rule and the front matter its clients read', () => {
    const text = readFileSync(SKILL_PATH, 'utf8');

    expect(text).toContain('relay `next_command`; do not state approval unless `factory approve` returned success');
    expect(text.startsWith('---\nname: factory\n')).toBe(true);
  });
});
