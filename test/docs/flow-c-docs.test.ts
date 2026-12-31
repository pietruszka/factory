import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';

import { REPO_ROOT } from '../support/todo-sandbox.js';

const read = (...parts: string[]): string => readFileSync(join(REPO_ROOT, ...parts), 'utf8');

const SKILL = read('skills', 'factory', 'SKILL.md');
const REFERENCE = read('docs', 'reference', 'flow-c.md');
const HANDBOOK = read('docs', 'handbook', 'flow-c.md');

/** Written out here, not read from the code, so a changed name fails this test. */
const PHASES = ['preflight', 'routing', 'context', 'grilling', 'mockup', 'awaiting_mockup_approval', 'changes_requested', 'approved'];
const REFUSALS = ['refine_not_resumable', 'not_awaiting_mockup_approval', 'refinement_not_approved', 'ticket_changed', 'refinement_incomplete'];
const COMMANDS = ['factory refine <ticket>', 'factory resume <ticket> --approve', 'factory resume <ticket> --changes --note', 'factory plan <ticket>'];

describe('flow C docs', () => {
  test('the front-door skill names the commands and refusals of flow C', () => {
    for (const command of COMMANDS) expect(SKILL).toContain(command);
    expect(SKILL).toContain('refine_not_resumable');
    expect(SKILL).toContain('refinement_not_approved');
    expect(SKILL).toContain('ticket_changed');
    expect(SKILL).toContain('refinement_incomplete');
  });

  test('the reference page lists every phase and the refusals a person can see', () => {
    for (const phase of PHASES) expect(REFERENCE).toContain(`\`${phase}\``);
    for (const refusal of REFUSALS) expect(REFERENCE).toContain(refusal);
    for (const page of [REFERENCE, HANDBOOK, SKILL, read('docs', 'reference', 'cli.md'), read('docs', 'reference', 'flows.md')]) expect(page).not.toContain('refine_not_needed');
  });

  test('the reference page says flow C writes nothing to Jira and confines FigCraft to the run folder', () => {
    expect(REFERENCE).toContain('TicketSource');
    expect(REFERENCE).toContain('--automation-read-root');
    expect(REFERENCE).toContain('--automation-write-root');
    expect(REFERENCE).toContain('run folder');
  });

  test('the handbook page links to the reference page and the front door has the same commands', () => {
    expect(HANDBOOK).toContain('](/reference/flow-c)');
    expect(HANDBOOK).toContain('factory resume FE-123 --approve');
    expect(HANDBOOK).toContain('factory resume FE-123 --changes --note');
    expect(HANDBOOK).toContain('factory plan FE-123');
  });

  test('no private identifiers in the flow C docs', () => {
    const privacy = [/piotr/i, /pietruszka/i, /atlassian\.net/i, /\/Users\//, /\/home\//, /[\w.+-]+@[\w-]+\.\w+/];
    for (const text of [SKILL, REFERENCE, HANDBOOK]) {
      for (const pattern of privacy) expect(text).not.toMatch(pattern);
    }
  });
});
