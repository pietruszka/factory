// @vitest-environment jsdom
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { act } from 'react';
import { http, HttpResponse } from 'msw';
import { afterEach, expect, test, vi } from 'vitest';

import { mockRunList, server } from '../support/msw';
import { openAt } from '../support/render-routes';

const EMPTY_LIST = { runs: [], active: { count: 0 }, week: { count: 0, cost: '–' } };

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(document, 'startViewTransition');
  Reflect.deleteProperty(document, 'fonts');
  Reflect.deleteProperty(Object.getPrototypeOf(document.body.style), 'viewTransitionClass');
});

function holdList(): () => void {
  let release = () => {};
  mockRunList([new Promise((resolve) => {
    release = () => resolve(EMPTY_LIST);
  })]);
  return () => release();
}

/** jsdom has no View Transitions. This records every transition class React writes on an element. */
function spyOnTransitions(): Set<string> {
  const seen = new Set<string>();
  Object.defineProperty(Object.getPrototypeOf(document.body.style), 'viewTransitionClass', {
    configurable: true,
    set: (name: string) => seen.add(name),
    get: () => '',
  });
  Object.assign(document, {
    fonts: { status: 'loaded' },
    startViewTransition({ update }: { update: () => void }) {
      update();
      return { ready: Promise.resolve(), finished: Promise.resolve(), skipTransition() {} };
    },
  });
  return seen;
}

function reduceMotion(reduce: boolean): void {
  vi.stubGlobal('matchMedia', () => ({ matches: reduce }));
}

function conveyor(): string {
  return decodeURIComponent(screen.getByTestId('app.loading.conveyor').getAttribute('src') ?? '');
}

test('a screen with no data shows the status view with the moving conveyor, then the page', async () => {
  reduceMotion(false);
  const transitions = spyOnTransitions();
  const release = holdList();
  openAt('/runs');
  expect(screen.getByRole('status').textContent).toBe('loading runs...');
  expect(conveyor()).toContain('<animate');
  const moving = screen.getByTestId('app.loading.conveyor');
  expect(conveyor()).not.toContain('dur="4.0s"');

  await act(async () => release());
  expect(await screen.findByTestId('run-list.footer')).toBeTruthy();
  expect(screen.queryByRole('status')).toBeNull();
  expect(screen.getByTestId('app.loading.sweep')).toBeTruthy();
  await vi.waitFor(() => expect([...transitions]).toContain('gate-in'));
  // The loading view stays for the sweep, on the same node so the conveyor does not restart or freeze.
  expect(screen.getByTestId('app.loading.conveyor')).toBe(moving);
  // jsdom has no AnimationEvent, so React listens for the prefixed name.
  fireEvent(screen.getByTestId('app.loading.leaving'), new Event('webkitAnimationEnd', { bubbles: true }));
  expect(screen.queryByTestId('app.loading.conveyor')).toBeNull();
});

test('reduced motion shows a still conveyor and no sweep', async () => {
  reduceMotion(true);
  const release = holdList();
  openAt('/runs');
  expect(conveyor()).not.toContain('<animate');

  await act(async () => release());
  expect(await screen.findByTestId('run-list.footer')).toBeTruthy();
  expect(screen.queryByTestId('app.loading.sweep')).toBeNull();
});

test('a page that opens from cached data does not sweep', async () => {
  server.use(http.get('/api/runs/:runId', () => HttpResponse.json({ schema_version: 1, run: null })));
  mockRunList([EMPTY_LIST]);
  const router = openAt('/runs');
  await screen.findByTestId('run-list.footer');
  await act(() => router.navigate('/runs/none'));
  await screen.findByTestId('run-detail.empty');
  await act(() => router.navigate('/runs'));
  expect(screen.queryByRole('status')).toBeNull();
  expect(screen.queryByTestId('app.loading.sweep')).toBeNull();
});

test('only the first screen after a page load gets the conveyor and the sweep', async () => {
  reduceMotion(false);
  let answer = () => {};
  server.use(http.get('/api/runs/:runId', () => new Promise<Response>((resolve) => {
    answer = () => resolve(HttpResponse.json({ schema_version: 1, run: null }));
  })));
  mockRunList([EMPTY_LIST]);
  const router = openAt('/runs');
  await screen.findByTestId('run-list.footer');
  fireEvent(screen.getByTestId('app.loading.leaving'), new Event('webkitAnimationEnd', { bubbles: true }));

  await act(() => router.navigate('/runs/later'));
  expect(screen.getByRole('status').textContent).toBe('loading run...');
  expect(screen.queryByTestId('app.loading.conveyor')).toBeNull();
  await act(async () => answer());
  expect(await screen.findByTestId('run-detail.empty')).toBeTruthy();
  expect(screen.queryByTestId('app.loading.sweep')).toBeNull();
});
