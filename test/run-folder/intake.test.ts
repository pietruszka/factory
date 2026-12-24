import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import { parseTicketKey } from '../../src/platform/ticket-key.js';
import { createRecordingTicketSource } from '../../src/ports/ticket-source.js';
import { createRunFolder } from '../../src/run-folder/create.js';
import { openRunFolder } from '../../src/run-folder/folder.js';
import { intakeTicket } from '../../src/run-folder/intake.js';
import { cleanupTempHomes, makeTempHome } from '../support/temp-home.js';
import { envFor, markedHome } from '../support/todo-sandbox.js';

afterEach(cleanupTempHomes);

const AC1_DIGEST = '681db3c98a256778211c5b3f18336dfc4f182b05ebd573df3040f4282a1a2ac5';
const AC3_DIGEST = 'fc5b67d285c0682bfdcc6103f185a566aa8208c5fb63894f3e067903e57ec405';

const FIXTURE = {
  key: 'FE-123',
  summary: 'Example summary',
  description: 'Example description.',
  acceptanceCriteria: 'Given a run folder, intake writes ticket.json.',
  status: 'To Do',
  labels: ['flow-a'],
};

interface Sandbox {
  env: NodeJS.ProcessEnv;
  folder: string;
}

function sandbox(): Sandbox {
  const tmp = makeTempHome();
  const home = markedHome(tmp);
  const env = envFor(tmp, home);
  const folder = createRunFolder({ env, repo: 'example-frontend', ticket: 'FE-123' });
  openRunFolder(env, { repo: 'example-frontend', ticket: 'FE-123' }).run('run-1').create();
  return { env, folder: join(folder, 'runs', 'run-1') };
}

async function intake(env: NodeJS.ProcessEnv, ticket: typeof FIXTURE) {
  const source = createRecordingTicketSource({ tickets: { 'FE-123': ticket } });
  await intakeTicket({ env, repo: 'example-frontend', ticket: parseTicketKey('FE-123', 'factory plan FE-123'), runId: 'run-1', source });
  return source;
}

function readSnapshot(folder: string): { ticket: unknown; hash: { algorithm: string; digest: string } } {
  return JSON.parse(readFileSync(join(folder, 'ticket.json'), 'utf8')) as {
    ticket: unknown;
    hash: { algorithm: string; digest: string };
  };
}

describe('ticket intake', () => {
  test('intake of a scripted FE-123 ticket writes ticket.json with that ticket and a hash of the counted field set', async () => {
    const sb = sandbox();
    const source = await intake(sb.env, FIXTURE);

    expect(readSnapshot(sb.folder)).toEqual({
      ticket: FIXTURE,
      hash: { algorithm: 'sha256', digest: AC1_DIGEST },
    });
    expect(source.calls).toEqual([{ method: 'fetchTicket', key: 'FE-123' }]);
  });

  test('a change to a field outside the counted set leaves the stored hash unchanged', async () => {
    const sb = sandbox();
    const ticket = { ...FIXTURE, labels: ['m2'] };
    await intake(sb.env, ticket);

    const snapshot = readSnapshot(sb.folder);
    expect(snapshot.hash).toEqual({ algorithm: 'sha256', digest: AC1_DIGEST });
    expect(snapshot.ticket).toEqual(ticket);
  });

  test('a change to a counted field changes the stored hash', async () => {
    const sb = sandbox();
    const ticket = { ...FIXTURE, summary: 'Changed summary' };
    await intake(sb.env, ticket);

    const snapshot = readSnapshot(sb.folder);
    expect(snapshot.hash.digest).toBe(AC3_DIGEST);
    expect(snapshot.hash.digest).not.toBe(AC1_DIGEST);
    expect(snapshot.ticket).toEqual(ticket);
  });
});
