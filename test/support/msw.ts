import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll } from 'vitest';

export const server = setupServer();

export const DEFAULT_SERVER = {
  host: '127.0.0.1',
  port: 4317,
  factory_version: '0.1.0',
  db_schema_version: 1 as number | null,
  poll_interval_ms: 1000,
};

/** Queues `GET /api/list`. A Promise is the handler result so a test can hold that poll. An `HttpResponse` is returned as-is. Also answers `GET /api/server` and counts those calls. */
export function mockRunList(
  bodies: readonly unknown[],
  inspectServer = DEFAULT_SERVER,
): { requests: () => number; serverRequests: () => number } {
  let index = 0;
  let requests = 0;
  let serverRequests = 0;
  server.use(
    http.get('/api/server', () => {
      serverRequests += 1;
      return HttpResponse.json({ schema_version: 1, server: inspectServer });
    }),
    http.get('/api/list', () => {
      requests += 1;
      const body = bodies[Math.min(index, bodies.length - 1)];
      index += 1;
      if (body instanceof HttpResponse) return body;
      if (body instanceof Promise) return body.then((value) => value instanceof HttpResponse ? value : HttpResponse.json(value as object));
      return HttpResponse.json(body as object);
    }),
  );
  return { requests: () => requests, serverRequests: () => serverRequests };
}

/** `GET /api/runs/:runId` plus an empty events list, so the run page can open without a second fetch stub. */
export function mockRunDetail(detail: unknown): void {
  server.use(
    http.get('/api/runs/:runId/events', () => HttpResponse.json({ schema_version: 1, events: [] })),
    http.get('/api/runs/:runId', () => HttpResponse.json(detail as object)),
  );
}

beforeAll(() => {
  server.listen({ onUnhandledFrame: 'error' });
});

afterEach(() => {
  server.resetHandlers();
});

afterAll(() => {
  server.close();
});
