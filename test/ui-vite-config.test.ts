import { afterEach, expect, test, vi } from 'vitest';

const previous = process.env.FACTORY_INSPECT_PORT;

afterEach(() => {
  if (previous === undefined) delete process.env.FACTORY_INSPECT_PORT;
  else process.env.FACTORY_INSPECT_PORT = previous;
});

/** A fresh load of `ui/vite.config.ts`. */
async function loadConfig() {
  vi.resetModules();
  const { default: config } = await import('../ui/vite.config.js');
  return config;
}

test('proxies /api to FACTORY_INSPECT_PORT, or 4317 when unset', async () => {
  delete process.env.FACTORY_INSPECT_PORT;
  const unset = await loadConfig();
  expect(unset.server?.host).toBe('127.0.0.1');
  expect(unset.server?.proxy?.['/api']).toBe('http://127.0.0.1:4317');

  process.env.FACTORY_INSPECT_PORT = '';
  expect((await loadConfig()).server?.proxy?.['/api']).toBe('http://127.0.0.1:4317');

  process.env.FACTORY_INSPECT_PORT = '4401';
  expect((await loadConfig()).server?.proxy?.['/api']).toBe('http://127.0.0.1:4401');
});
