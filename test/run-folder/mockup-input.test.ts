import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import { parseTicketKey } from '../../src/platform/ticket-key.js';
import { createRecordingTicketSource } from '../../src/ports/ticket-source.js';
import { createRunFolder } from '../../src/run-folder/create.js';
import { openRunFolder } from '../../src/run-folder/folder.js';
import { intakeTicket, readTicketSnapshot } from '../../src/run-folder/intake.js';
import { readMockupInput } from '../../src/run-folder/mockup-input.js';
import { cleanupTempHomes, makeTempHome } from '../support/temp-home.js';
import { envFor, markedHome } from '../support/todo-sandbox.js';

afterEach(cleanupTempHomes);

/** A 4 by 3 PNG. */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAADklEQVR4nGNoQAIMODkAXzYSAY5zHKsAAAAASUVORK5CYII=', 'base64');
const IDS = { repo: 'example-frontend', ticket: 'FE-123', runId: 'run-1' };

function file(content: Buffer): { dir: string; name: string } {
  const dir = makeTempHome();
  writeFileSync(join(dir, 'design.png'), content);
  return { dir, name: 'design.png' };
}

describe('readMockupInput', () => {
  test.each([
    ['cut off before IEND', PNG.subarray(0, PNG.length - 12)],
    ['a flipped byte', Buffer.from(PNG.map((byte, at) => (at === 45 ? byte ^ 1 : byte)))],
    ['only the signature', PNG.subarray(0, 8)],
  ])('refuses a damaged PNG: %s', (_name, content) => {
    const { dir, name } = file(content);
    expect(() => readMockupInput(dir, name)).toThrow('The mockup file design.png is a damaged or incomplete PNG.');
  });

  test('refuses a file that is not there', () => {
    expect(() => readMockupInput(makeTempHome(), 'nope.png')).toThrow('does not exist or is not a file.');
  });

  test.each([
    ['desktop', [{ name: 'phone', width: 3, height: 4 }, { name: 'desktop', width: 4, height: 3 }]],
    [undefined, [{ name: 'phone', width: 3, height: 4 }]],
  ])('intake names the ui.viewports entry of the PNG size: %s', async (viewport, viewports) => {
    const { dir, name } = file(PNG);
    const env = envFor(dir, markedHome(dir));
    createRunFolder({ env, repo: IDS.repo, ticket: IDS.ticket });
    openRunFolder(env, IDS).run(IDS.runId).create();
    const ticket = parseTicketKey('FE-123', 'factory plan FE-123');
    const source = createRecordingTicketSource({
      tickets: { 'FE-123': { key: 'FE-123', summary: 's', description: 'd', acceptanceCriteria: 'a', status: 'To Do' } },
    });

    await intakeTicket({ env, ...IDS, ticket, source, mockup: readMockupInput(dir, name), viewports });

    expect(readTicketSnapshot({ env, ...IDS })?.mockup?.viewport).toBe(viewport);
    expect(readFileSync(openRunFolder(env, IDS).run(IDS.runId).mockup.path)).toEqual(PNG);
  });
});
