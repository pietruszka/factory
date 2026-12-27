// @vitest-environment jsdom
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { renderHook, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { useConversation } from '../../ui/hooks/use-conversation';
import { useGateEvidence } from '../../ui/hooks/use-gate-evidence';
import { useRefinement } from '../../ui/hooks/use-refinement';
import { useRunDetail } from '../../ui/hooks/use-run-detail';
import { useRunEvents } from '../../ui/hooks/use-run-events';
import { useRunStep } from '../../ui/hooks/use-run-step';
import { useScreenshots } from '../../ui/hooks/use-screenshots';
import { Providers } from '../../ui/routes';
import { DEFAULT_SERVER, server } from '../support/msw';

const RUN = 'run/1 ?#%';
const STEP = 'build/a b';
const ATTEMPT = '1/2';
const RUN_PATH = '/api/runs/run%2F1%20%3F%23%25';
const STEP_PATH = `${RUN_PATH}/steps/build%2Fa%20b/1%2F2`;

let paths: string[] = [];

beforeEach(() => {
  paths = [];
  server.use(
    http.get('/api/server', () => HttpResponse.json({ schema_version: 1, server: DEFAULT_SERVER })),
    http.get('/api/runs/*', ({ request }) => {
      paths.push(new URL(request.url).pathname);
      return new HttpResponse(null, { status: 404 });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

test.each<[string, string, () => unknown]>([
  ['useRunDetail', RUN_PATH, () => useRunDetail(RUN)],
  ['useRunEvents', `${RUN_PATH}/events`, () => useRunEvents(RUN, 'passed')],
  ['useGateEvidence', `${RUN_PATH}/gates`, () => useGateEvidence(RUN, 'passed')],
  ['useRefinement', `${RUN_PATH}/refinement`, () => useRefinement(RUN, 'passed')],
  ['useRunStep', STEP_PATH, () => useRunStep(RUN, STEP, ATTEMPT, 'passed')],
  ['useConversation', `${STEP_PATH}/conversation`, () => useConversation(RUN, STEP, ATTEMPT, false)],
  // Screenshots are read for step `build` only.
  ['useScreenshots', `${RUN_PATH}/steps/build/1%2F2/screenshots`, () => useScreenshots(RUN, 'build', ATTEMPT, 'done', null)],
])('%s encodes the ids in its URL', async (_name, path, hook) => {
  renderHook(hook, { wrapper: Providers });
  await waitFor(() => expect(paths).toEqual([path]));
});

test('the conversation stream encodes the ids in its URL', async () => {
  const opened: string[] = [];
  vi.stubGlobal('EventSource', class extends EventTarget {
    constructor(url: URL) {
      super();
      opened.push(url.pathname);
    }
    close(): void {}
  });
  server.use(http.get('/api/runs/:runId/steps/:step/:attempt/conversation', () => HttpResponse.json({
    schema_version: 1,
    conversation: { stem: 'build', live: true, secrets: 0, empty_reason: null, prompt_path: 'prompts/build.md', prompt_bytes: null, records: [] },
  })));
  renderHook(() => useConversation(RUN, STEP, ATTEMPT, true), { wrapper: Providers });
  await waitFor(() => expect(opened).toEqual([`${STEP_PATH}/conversation/stream`]));
});

test('one file in ui/hooks calls fetch and one reads the poll interval', () => {
  const hooks = join(import.meta.dirname, '../../ui/hooks');
  const having = (text: string): string[] =>
    readdirSync(hooks).filter((file) => readFileSync(join(hooks, file), 'utf8').includes(text)).sort();
  expect(having('fetch(')).toEqual(['request.ts']);
  // use-server.ts holds the schema of the field.
  expect(having('poll_interval_ms')).toEqual(['use-poll-interval.ts', 'use-server.ts']);
});
