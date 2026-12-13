import { afterEach, expect, test } from 'vitest';

import { openEventLog, openEventLogReadOnly } from '../../src/event-log/open.js';
import { refused } from '../../src/platform/errors.js';
import { openSession, sessionOf, withRun } from '../../src/session/session.js';
import { createFakeDeps } from '../support/fake-deps.js';
import { cleanupEventLogTest, errorFields, eventLogSandbox, runInput, thrownBy, track } from '../support/event-log.js';

afterEach(cleanupEventLogTest);

const BODY_ERROR = {
  code: 'not_awaiting_approval',
  message: 'Run run-1 of FE-123 is building, not awaiting_approval.',
  where: 'runs.status (run-1)',
  next: 'Check the run with `factory status FE-123`.',
};

function seedClosed() {
  const sb = eventLogSandbox();
  const deps = createFakeDeps();
  const log = track(openEventLog({ env: sb.env, deps, factoryVersion: '0.0.0-test' }));
  log.insertRun(runInput({ run_id: 'run-1', repo: 'example-frontend', ticket: 'FE-123', status: 'building', flow: 'A' }));
  log.close();
  return { sb, deps };
}

test('a FactoryError thrown inside withRun keeps its code and exit code and the log opens again', () => {
  const { sb, deps } = seedClosed();

  const error = thrownBy(() =>
    withRun(
      {
        env: sb.env,
        deps,
        factoryVersion: '0.0.0-test',
        repo: 'example-frontend',
        ticket: 'FE-123',
        which: 'open',
        lead: 'running-or-stopped',
        did: 'signalled',
        where: 'FE-123',
        next: 'Check the ticket and run the command from the checkout of the repo the run belongs to.',
      },
      () => {
        throw refused(BODY_ERROR);
      },
    ),
  );

  expect(errorFields(error)).toEqual({ isFactoryError: true, ...BODY_ERROR, exitCode: 2 });
  const log = track(openEventLog({ env: sb.env, deps, factoryVersion: '0.0.0-test' }));
  const reader = track(openEventLogReadOnly({ env: sb.env }));
  expect(reader.query('SELECT run_id FROM runs WHERE run_id = ?', 'run-1')).toEqual([{ run_id: 'run-1' }]);
  log.close();
  reader.close();
});

test('closing a session twice does not throw', () => {
  const { sb, deps } = seedClosed();
  const session = openSession({ env: sb.env, deps, factoryVersion: '0.0.0-test' });
  if (session === undefined) throw new Error('expected a session for an existing event log');

  session.close();
  session.close();
});

test('sessionOf close leaves the caller log open', () => {
  const sb = eventLogSandbox();
  const deps = createFakeDeps();
  const log = track(openEventLog({ env: sb.env, deps, factoryVersion: '0.0.0-test' }));
  log.insertRun(runInput({ run_id: 'run-1', repo: 'example-frontend', ticket: 'FE-123' }));
  const reader = track(openEventLogReadOnly({ env: sb.env }));
  const session = sessionOf({ env: sb.env, deps, log, reader });

  session.close();
  session.close();

  expect(reader.query('SELECT run_id FROM runs WHERE run_id = ?', 'run-1')).toEqual([{ run_id: 'run-1' }]);
});
