import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';

import { BUG_PLAN, errorOf, query, RED, runFile, status, useFlowE, WRITE } from '../support/flow-e.js';

const { requests, home, plan, approvePlan, run } = useFlowE();

const BODY = '{"todos":[{"id":1,"done":null}]}\n';
const APPROACH = 'Add two todos, then tick the second.';
/** The bug plan with an approach that says how response.json is replayed. */
const REPLAY_PLAN = {
  ...BUG_PLAN,
  edits: (BUG_PLAN.edits ?? []).map((edit) => ({
    ...edit,
    content: String(edit.content).replace(APPROACH, 'Serve response.json through a fetch stub, then tick the second.'),
  })),
};

/** Writes a file next to the checkout and returns the flag that names it. */
function evidence(name: string, content: string): string[] {
  const path = join(home(), name);
  writeFileSync(path, content);
  return ['--evidence', path];
}

/** A 4 by 3 PNG and another of 2 by 2. */
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAADklEQVR4nGNoQAIMODkAXzYSAY5zHKsAAAAASUVORK5CYII=';
const PNG_SHA256 = 'e7fa26235ccee3f2c64e62bf424478f6177929a8a29b3c5c3cb4e033b519a496';
const OTHER_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAADklEQVR4nGNoAAMGCAUAKg4GARWeQtcAAAAASUVORK5CYII=';

function mockup(content: Buffer | string): string[] {
  const path = join(home(), 'design.png');
  writeFileSync(path, content);
  return ['--mockup', path];
}

const runs = () => Number(query('SELECT COUNT(*) AS n FROM runs')[0]?.n);
const changed = () =>
  query("SELECT payload_json FROM events WHERE type = 'ticket_check'").map((row): unknown => JSON.parse(String(row.payload_json)));

describe('factory plan --evidence', () => {
  test('the file is copied, the planner prompt names it, and the plan must say how it is replayed', async () => {
    const planned = await plan(BUG_PLAN, evidence('response.json', BODY));

    expect(planned.exitCode).toBe(1);
    expect(errorOf(planned)).toMatchObject({
      code: 'plan_invalid',
      message: 'plan.md repro.approach must name response.json and say how the test replays it.',
    });
    expect(runFile('evidence/input/response.json')).toBe(BODY);

    expect((await plan(REPLAY_PLAN, evidence('response.json', BODY))).exitCode).toBe(0);
    const prompt = runFile('prompts/plan.md');
    expect(prompt).toContain('/evidence/input/response.json');
    expect(prompt).toContain(BODY.trim());
    expect(prompt).toContain('Never call a deployed or staging URL.');
  });

  test('a token is redacted in the copy, in the worker prompt and in the saved prompt', async () => {
    const token = 'ghp_exampleexample1234';
    await plan(REPLAY_PLAN, evidence('response.json', `{"token":"${token}"}`));

    expect(runFile('evidence/input/response.json')).toBe('{"token":"[REDACTED]"}');
    expect(runFile('prompts/plan.md')).toContain('{"token":"[REDACTED]"}');
    expect(requests.at(-1)?.prompt).not.toContain(token);
  });

  test('a deployed-only bug with evidence is accepted as flow E (FAC-126)', async () => {
    const description = '`src/todos.ts` fails only on staging.';
    expect(errorOf(await plan(REPLAY_PLAN, [], description))).toMatchObject({ code: 'route_deployed_only' });

    const planned = await plan(REPLAY_PLAN, evidence('response.json', BODY), description);

    expect(planned.exitCode, planned.stdout).toBe(0);
    const route = query("SELECT payload_json FROM events WHERE type = 'route' ORDER BY id DESC")[0];
    expect(JSON.parse(String(route?.payload_json))).toMatchObject({ flow: 'E', decision: 'accept', rule: 'label:bug+tier:T1' });
  });

  test.each([
    ['evidence_too_large', 'big.json', 'x'.repeat(2 * 1024 * 1024)],
    ['evidence_type', 'screen.png', 'x'],
  ])('%s is refused before the open run is abandoned or a worker starts', async (code, name, content) => {
    const before = runs();
    const refused = await plan(REPLAY_PLAN, evidence(name, content));

    expect(refused.exitCode).toBe(2);
    expect(errorOf(refused)).toMatchObject({ code });
    expect(requests).toEqual([]);
    expect(runs()).toBe(before);
    expect(status()).toBe('awaiting_approval');
  });

  test('a file that does not exist is refused', async () => {
    const refused = await plan(REPLAY_PLAN, ['--evidence', 'nope.json']);
    expect(refused.exitCode).toBe(2);
    expect(errorOf(refused)).toMatchObject({ code: 'evidence_missing' });
  });
});

describe('factory run with evidence', () => {
  const approveWithEvidence = async () => {
    await approvePlan(REPLAY_PLAN, evidence('response.json', BODY));
    requests.length = 0;
  };

  test('a file that changed after the approval is refused like a changed ticket', async () => {
    await approveWithEvidence();
    evidence('response.json', '{"todos":[]}\n');

    const ran = await run({ write_repro: WRITE }, {});

    expect(ran.exitCode).toBe(2);
    expect(errorOf(ran)).toMatchObject({
      code: 'ticket_changed',
      message: 'Ticket changed since the snapshot (evidence). Re-plan with factory plan FE-123 --replace --evidence <file>.',
    });
    expect(changed()).toEqual([{ ok: false, changed: ['evidence'] }]);
    expect(requests).toEqual([]);
    expect(status()).toBe('awaiting_approval');
  });

  test('another file, or a file the plan never had, is refused', async () => {
    expect(errorOf(await run({}, {}, evidence('late.log', 'x')))).toMatchObject({ code: 'ticket_changed' });
    await approveWithEvidence();
    expect(errorOf(await run({}, {}, evidence('other.json', '{}')))).toMatchObject({ code: 'ticket_changed' });
    expect(requests).toEqual([]);
  });

  test('a deleted original does not stop the run, and write_repro gets the evidence', async () => {
    await approveWithEvidence();
    rmSync(join(home(), 'response.json'));

    await run({ write_repro: WRITE }, { testOne: [RED] });

    expect(requests.map((request) => request.stepId)).toEqual(['write_repro', 'build']);
    expect(requests[0]?.prompt).toContain('/evidence/input/response.json');
    expect(requests[0]?.prompt).toContain('otherwise through a plain fetch stub');
    expect(requests[1]?.prompt).toContain('**/package.json');
  });

  const ADDS_PACKAGE = { edits: [{ path: 'package.json', content: '{"devDependencies":{"nock":"14.0.0"}}\n' }], costUsd: 0 };

  test.each([
    ['write_repro', { write_repro: ADDS_PACKAGE }],
    ['build', { write_repro: WRITE, build: ADDS_PACKAGE }],
  ])('a new dependency in %s ends the run as breach', async (step, steps) => {
    await approveWithEvidence();

    const ran = await run(steps, { testOne: [RED] });

    expect(ran.exitCode).toBe(3);
    expect(errorOf(ran)?.message).toBe(`The ${step} step for FE-123 stopped as breach. It changed package.json.`);
    expect(status()).toBe('breach');
  });
});

describe('--mockup', () => {
  test('plan copies the file and records its sha256, and run refuses another mockup (FAC-246)', async () => {
    await approvePlan(REPLAY_PLAN, mockup(Buffer.from(PNG, 'base64')));

    expect(runFile('context/mockup.png')).toBe(Buffer.from(PNG, 'base64').toString('utf8'));
    expect(JSON.parse(runFile('ticket.json'))).toMatchObject({ mockup: { sha256: PNG_SHA256, width: 4, height: 3 } });

    requests.length = 0;
    const ran = await run({}, {}, mockup(Buffer.from(OTHER_PNG, 'base64')));

    expect(ran.exitCode).toBe(2);
    expect(errorOf(ran)).toMatchObject({
      code: 'ticket_changed',
      message: 'Ticket changed since the snapshot (mockup). Re-plan with factory plan FE-123 --replace --mockup <file>.',
    });
    expect(requests).toEqual([]);
  });

  test('a file that is not a PNG is refused before any agent call', async () => {
    const refused = await plan(REPLAY_PLAN, mockup('GIF89a'));

    expect(refused.exitCode).toBe(2);
    expect(errorOf(refused)).toMatchObject({ code: 'mockup_type', message: 'The mockup file design.png is not a PNG.' });
    expect(requests).toEqual([]);
  });
});
