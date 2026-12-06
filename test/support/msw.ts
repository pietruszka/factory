import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll } from 'vitest';

export const server = setupServer();

/** Queues `GET /api/list`. A Promise is the handler result so a test can hold that poll. An `HttpResponse` is returned as-is. */
export function mockRunList(bodies: readonly unknown[]): { requests: () => number } {
  let index = 0;
  let requests = 0;
  server.use(http.get('/api/list', () => {
    requests += 1;
    const body = bodies[Math.min(index, bodies.length - 1)];
    index += 1;
    if (body instanceof HttpResponse) return body;
    if (body instanceof Promise) return body.then((value) => value instanceof HttpResponse ? value : HttpResponse.json(value as object));
    return HttpResponse.json(body as object);
  }));
  return { requests: () => requests };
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
