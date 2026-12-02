import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { resolveConfig, type HeadConfig } from 'vitepress';
import { serviceWorkerRegisterScript, serviceWorkerScope } from '../../docs/.vitepress/pwa.js';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const ORIGIN = 'https://pietruszka.github.io';
const SCOPE = `${ORIGIN}/factory/`;
const swSource = readFileSync(new URL('../../docs/public/sw.js', import.meta.url), 'utf8');

test('the manifest is scoped to /factory/', () => {
  const manifest = JSON.parse(readFileSync(new URL('../../docs/public/manifest.webmanifest', import.meta.url), 'utf8'));
  const scope = serviceWorkerScope('/factory/');
  expect(scope).toBe('/factory/');
  expect(manifest.id).toBe(scope);
  expect(manifest.scope).toBe(scope);
  expect(manifest.start_url).toBe(scope);
  expect(manifest.display).toBe('standalone');
  expect(manifest.icons).toEqual([
    expect.objectContaining({
      src: `${scope}icons/icon-192.png`,
      sizes: '192x192',
      type: 'image/png',
      purpose: 'any',
    }),
    expect.objectContaining({
      src: `${scope}icons/icon-512.png`,
      sizes: '512x512',
      type: 'image/png',
      purpose: 'any',
    }),
    expect.objectContaining({
      src: `${scope}icons/icon-maskable-512.png`,
      sizes: '512x512',
      type: 'image/png',
      purpose: 'maskable',
    }),
  ]);
  expect(manifest.icons.some((icon: { src: string }) => icon.src.endsWith('.svg'))).toBe(false);
});

test('the icon files are pngs', () => {
  for (const name of ['icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png']) {
    const bytes = readFileSync(new URL(`../../docs/public/icons/${name}`, import.meta.url));
    expect([...bytes.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  }
});

test('pages advertise the installable app', async () => {
  const site = await resolveConfig(repoRoot + '/docs', 'build');
  const html = renderHead(site.site.head);
  expect(html).toContain('rel="manifest" href="/factory/manifest.webmanifest"');
  expect(html).toContain('rel="apple-touch-icon" href="/factory/icons/apple-touch-icon.png"');
  expect(html).toContain('rel="icon" href="/factory/favicon.svg"');
  expect(html).toContain('name="theme-color" content="#1b1b1f" media="(prefers-color-scheme: dark)"');
  expect(html).toContain('name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)"');
  expect(html).toContain('name="apple-mobile-web-app-capable" content="yes"');
  expect(html).toContain('name="mobile-web-app-capable" content="yes"');
  expect(html).toContain('name="apple-mobile-web-app-title" content="factory"');
  const script = serviceWorkerRegisterScript('/factory/');
  expect(script).toContain("navigator.serviceWorker.register(scope + 'sw.js', { scope: scope })");
  expect(script).toContain('const scope = "/factory/"');
  expect(script).not.toContain('</');
  expect(html).toContain(script);
  const menus = JSON.stringify(site.site.themeConfig);
  expect(menus).not.toContain('offline');
  expect(site.pages).toContain('offline/index.md');
  const offline = readFileSync(new URL('../../docs/offline/index.md', import.meta.url), 'utf8');
  expect(offline).toContain('search: false');
  expect(offline).toContain('You are offline.');
  expect(offline).toContain('This page is not saved on this device.');
}, 30_000);

test('the register script skips the vite dev server', () => {
  const script = serviceWorkerRegisterScript('/factory/');
  expect(runRegister(script, false).beforeLoad).toBeUndefined();
  expect(runRegister(script, false).afterLoad).toEqual({
    url: '/factory/sw.js',
    scope: '/factory/',
  });
  const dev = runRegister(script, true);
  expect(dev.beforeLoad).toBeUndefined();
  expect(dev.afterLoad).toBeUndefined();
});

test('getting started and the readme explain install, scope, and cache bumps', () => {
  const gettingStarted = readFileSync(new URL('../../docs/getting-started.md', import.meta.url), 'utf8');
  const readme = readFileSync(new URL('../../README.md', import.meta.url), 'utf8');
  for (const text of [gettingStarted, readme]) {
    expect(text).toContain('/factory/');
    expect(text).toContain('docs:dev');
    expect(text).toContain('does not register');
    expect(text).toContain('CACHE_VERSION');
    expect(text).toMatch(/install/i);
    expect(text).toMatch(/uninstall|remove/i);
  }
  expect(gettingStarted).toContain('Install app');
  expect(gettingStarted).toContain('Add to Home Screen');
  expect(gettingStarted).toContain('Uninstall factory');
});

test('install precaches the shell and skips waiting', async () => {
  const worker = loadWorker(defaultFetch);
  await emit(worker.listeners.install);
  expect(worker.skipped()).toBe(1);
  expect(await cachedText(worker, SCOPE)).toContain('home-shell');
  expect(await cachedText(worker, `${SCOPE}offline/`)).toContain('offline-shell');
  expect(await cachedText(worker, `${SCOPE}manifest.webmanifest`)).toBe('{}');
  expect(await cachedText(worker, `${SCOPE}icons/icon-192.png`)).toBe('png');
  expect(await cachedText(worker, `${SCOPE}icons/icon-512.png`)).toBe('png');
  expect(await cachedText(worker, `${SCOPE}icons/icon-maskable-512.png`)).toBe('png');
  expect(await cachedText(worker, `${SCOPE}assets/font.woff2`)).toBe('font');
});

test('install does not skip waiting when a shell file fails', async () => {
  const worker = loadWorker(async (input) => {
    if (urlOf(input).endsWith('.webmanifest')) return new Response('no', { status: 500 });
    return defaultFetch(input);
  });
  await expect(emit(worker.listeners.install)).rejects.toThrow(/precache failed/);
  expect(worker.skipped()).toBe(0);
});

test('install refuses a dev-server shell', async () => {
  const worker = loadWorker(async (input) => {
    const url = urlOf(input);
    if (url === SCOPE || url === `${SCOPE}index.html`) {
      return new Response('<script src="/factory/@vite/client"></script>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      });
    }
    return defaultFetch(input);
  });
  await expect(emit(worker.listeners.install)).rejects.toThrow(/dev server/);
  expect(worker.skipped()).toBe(0);
  const shell = await worker.caches.open('factory-shell-1');
  expect(await shell.match(SCOPE)).toBeUndefined();
});

test('precache keeps the directory URL when only the file responds', async () => {
  const worker = loadWorker(async (input) => {
    const url = urlOf(input);
    if (url === SCOPE || url === `${SCOPE}offline/`) return new Response('no', { status: 404 });
    return defaultFetch(input);
  });
  await emit(worker.listeners.install);
  expect(await cachedText(worker, SCOPE)).toContain('home-shell');
  expect(await cachedText(worker, `${SCOPE}offline/`)).toContain('offline-shell');
});

test('activate deletes only outdated factory caches and claims clients', async () => {
  const worker = loadWorker(defaultFetch);
  await emit(worker.listeners.install);
  const old = await worker.caches.open('factory-shell-0');
  await old.put(`${SCOPE}old`, new Response('old'));
  const wiki = await worker.caches.open('kb-wiki-shell-2');
  await wiki.put(`${ORIGIN}/kb-wiki/`, new Response('wiki'));
  await emit(worker.listeners.activate);
  const names = await worker.caches.keys();
  expect(names).not.toContain('factory-shell-0');
  expect(names).toContain('kb-wiki-shell-2');
  expect(names).toContain('factory-shell-1');
  expect(names.filter((name) => name.startsWith('factory-'))).toEqual(['factory-shell-1']);
  expect(worker.claimed()).toBe(1);
  expect(await cachedText(worker, `${ORIGIN}/kb-wiki/`)).toBe('wiki');
});

test('fetch ignores other apps, other origins, the worker script, and non-GET', async () => {
  const worker = loadWorker(defaultFetch);
  await emit(worker.listeners.install);
  const cases = [
    fakeRequest(`${ORIGIN}/kb-wiki/`),
    fakeRequest(`${ORIGIN}/kb-wiki/app.js`),
    fakeRequest('https://example.com/factory/'),
    fakeRequest(`${ORIGIN}/factory-extra/`),
    fakeRequest(`${SCOPE}sw.js`),
    fakeRequest(`${SCOPE}@vite/client`),
    fakeRequest(SCOPE, { method: 'POST' }),
  ];
  for (const item of cases) {
    const result = await emit(worker.listeners.fetch, { request: item });
    expect(result.responded).toBe(false);
  }
});

test('navigations try the network, then the cached page, then the offline page', async () => {
  let online = true;
  let pageBody = 'article-v1';
  const worker = loadWorker(async (input) => {
    if (!online) throw new Error('offline');
    if (urlOf(input) === `${SCOPE}guide/`) {
      return new Response(pageBody, { status: 200, headers: { 'Content-Type': 'text/html' } });
    }
    return defaultFetch(input);
  });
  await emit(worker.listeners.install);
  const navigate = (path: string) =>
    emit(worker.listeners.fetch, { request: fakeRequest(`${SCOPE}${path}`, { mode: 'navigate' }) });

  expect(await textOf(await navigate('guide/'))).toBe('article-v1');
  pageBody = 'article-v2';
  expect(await textOf(await navigate('guide/'))).toBe('article-v2');
  online = false;
  expect(await textOf(await navigate('guide/'))).toBe('article-v2');
  const missing = await textOf(await navigate('missing/'));
  expect(missing).toContain('offline-shell');
  expect(missing).toContain('history.replaceState');
  expect(missing).toContain('/factory/offline/');
  const direct = await textOf(await navigate('offline/'));
  expect(direct).toContain('offline-shell');
  expect(direct).not.toContain('history.replaceState');
});

test('dev server HTML is not stored for a later offline hit', async () => {
  let online = true;
  const worker = loadWorker(async (input) => {
    if (!online) throw new Error('offline');
    if (urlOf(input) === `${SCOPE}draft/`) {
      return new Response('<script src="/factory/@vite/client"></script>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      });
    }
    return defaultFetch(input);
  });
  await emit(worker.listeners.install);
  await emit(worker.listeners.fetch, { request: fakeRequest(`${SCOPE}draft/`, { mode: 'navigate' }) });
  const pages = await worker.caches.open('factory-pages-1');
  expect(await pages.match(`${SCOPE}draft/`)).toBeUndefined();
  online = false;
  const offline = await emit(worker.listeners.fetch, {
    request: fakeRequest(`${SCOPE}draft/`, { mode: 'navigate' }),
  });
  expect(await textOf(offline)).toContain('offline-shell');
});

test('hashed assets are cache-first and other reads are stale while they revalidate', async () => {
  let css = 'v1';
  let fetches = 0;
  let bodyText = 'graph-v1';
  const worker = loadWorker(async (input) => {
    const url = urlOf(input);
    if (url.endsWith('/assets/chunk.css')) {
      fetches += 1;
      return new Response(css, { status: 200, headers: { 'Content-Type': 'text/css' } });
    }
    if (url === `${SCOPE}graph.json`) {
      return new Response(bodyText, { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return defaultFetch(input);
  });
  await emit(worker.listeners.install);
  const before = fetches;
  const asset = `${SCOPE}assets/chunk.css`;
  expect(await textOf(await emit(worker.listeners.fetch, { request: fakeRequest(asset) }))).toBe('v1');
  css = 'v2';
  expect(await textOf(await emit(worker.listeners.fetch, { request: fakeRequest(asset) }))).toBe('v1');
  expect(fetches).toBe(before + 1);

  const graph = `${SCOPE}graph.json`;
  expect(await textOf(await emit(worker.listeners.fetch, { request: fakeRequest(graph) }))).toBe('graph-v1');
  bodyText = 'graph-v2';
  expect(await textOf(await emit(worker.listeners.fetch, { request: fakeRequest(graph) }))).toBe('graph-v1');
  await waitFor(async () => {
    const hit = await worker.caches.match(graph);
    return hit ? hit.text() : '';
  }, 'graph-v2');
});

function renderHead(head: HeadConfig[]): string {
  return head
    .map(([tag, attrs, inner]) => {
      const open = `<${tag}${Object.entries(attrs).map(([key, value]) => ` ${key}="${value}"`).join('')}>`;
      if (tag === 'link' || tag === 'meta') return open;
      return `${open}${inner ?? ''}</${tag}>`;
    })
    .join('\n');
}

function runRegister(script: string, hasVite: boolean): { beforeLoad?: { url: string; scope: string }; afterLoad?: { url: string; scope: string } } {
  let registered: { url: string; scope: string } | undefined;
  let onLoad: (() => void) | undefined;
  const sandbox = {
    window: {
      addEventListener(type: string, fn: () => void) {
        if (type === 'load') onLoad = fn;
      },
    },
    document: {
      querySelector(selector: string) {
        return hasVite && selector.includes('@vite') ? { src: '/factory/@vite/client' } : null;
      },
    },
    navigator: {
      serviceWorker: {
        register(url: string, options: { scope: string }) {
          registered = { url, scope: options.scope };
          return Promise.resolve();
        },
      },
    },
  };
  runInNewContext(script, sandbox, { filename: 'register.js' });
  const beforeLoad = registered;
  onLoad?.();
  return { beforeLoad, afterLoad: registered === beforeLoad ? undefined : registered };
}

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function htmlResponse(marker: string): Response {
  return new Response(
    `<!doctype html><script>document.querySelector('script[src*="/@vite/"]')</script><link rel="stylesheet" href="/factory/assets/app.css"><p>${marker}</p>`,
    { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
  );
}

function defaultFetch(input: RequestInfo | URL): Response {
  const url = urlOf(input);
  if (url.endsWith('.png')) return new Response('png', { status: 200, headers: { 'Content-Type': 'image/png' } });
  if (url.endsWith('.svg')) {
    return new Response('<svg></svg>', { status: 200, headers: { 'Content-Type': 'image/svg+xml' } });
  }
  if (url.endsWith('.webmanifest')) {
    return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/manifest+json' } });
  }
  if (url.endsWith('/assets/app.css')) {
    return new Response('src: url("/factory/assets/font.woff2");', {
      status: 200,
      headers: { 'Content-Type': 'text/css' },
    });
  }
  if (url.endsWith('.woff2')) return new Response('font', { status: 200, headers: { 'Content-Type': 'font/woff2' } });
  if (url.includes('/offline')) return htmlResponse('offline-shell');
  if (url === SCOPE || url === `${SCOPE}index.html`) return htmlResponse('home-shell');
  return new Response('missing', { status: 404, headers: { 'Content-Type': 'text/plain' } });
}

function fakeRequest(url: string, init: { method?: string; mode?: string } = {}) {
  return {
    url,
    method: init.method ?? 'GET',
    mode: init.mode ?? 'same-origin',
    headers: { get: () => null },
  };
}

function createCaches() {
  const buckets = new Map<string, Map<string, Response>>();
  function bucket(name: string) {
    let store = buckets.get(name);
    if (!store) {
      store = new Map();
      buckets.set(name, store);
    }
    return store;
  }
  function keyOf(request: RequestInfo | { url: string }) {
    return typeof request === 'string' ? request : request.url;
  }
  return {
    async open(name: string) {
      const store = bucket(name);
      return {
        async put(request: RequestInfo | { url: string }, response: Response) {
          store.set(keyOf(request), response);
        },
        async match(request: RequestInfo | { url: string }) {
          const hit = store.get(keyOf(request));
          return hit ? hit.clone() : undefined;
        },
      };
    },
    async keys() {
      return [...buckets.keys()];
    },
    async delete(name: string) {
      return buckets.delete(name);
    },
    async match(request: RequestInfo | { url: string }) {
      const key = keyOf(request);
      for (const store of buckets.values()) {
        const hit = store.get(key);
        if (hit) return hit.clone();
      }
      return undefined;
    },
  };
}

function loadWorker(fetchImpl: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response> | Response) {
  const listeners: Record<string, (event: unknown) => void> = {};
  let skipped = 0;
  let claimed = 0;
  const caches = createCaches();
  const self = {
    location: new URL(`${SCOPE}sw.js`),
    registration: { scope: SCOPE },
    addEventListener(type: string, fn: (event: unknown) => void) {
      listeners[type] = fn;
    },
    skipWaiting() {
      skipped += 1;
      return Promise.resolve();
    },
    clients: {
      claim() {
        claimed += 1;
        return Promise.resolve();
      },
    },
  };
  runInNewContext(swSource, { self, caches, fetch: fetchImpl, URL, Response }, { filename: 'sw.js' });
  return {
    listeners,
    caches,
    skipped: () => skipped,
    claimed: () => claimed,
  };
}

async function emit(
  listener: ((event: unknown) => void) | undefined,
  event: Record<string, unknown> = {},
): Promise<{ responded: boolean; response?: Response }> {
  if (!listener) throw new Error('missing service worker listener');
  const jobs: Promise<unknown>[] = [];
  let response: Promise<Response> | Response | undefined;
  let responded = false;
  listener({
    ...event,
    waitUntil(job: Promise<unknown>) {
      jobs.push(job);
    },
    respondWith(job: Promise<Response> | Response) {
      responded = true;
      response = job;
    },
  });
  await Promise.all(jobs);
  return { responded, response: response ? await response : undefined };
}

async function cachedText(worker: ReturnType<typeof loadWorker>, url: string): Promise<string> {
  const hit = await worker.caches.match(url);
  expect(hit).toBeTruthy();
  return hit!.text();
}

async function textOf(result: { response?: Response }): Promise<string> {
  expect(result.response).toBeTruthy();
  return result.response!.text();
}

async function waitFor(read: () => Promise<string>, expected: string): Promise<void> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if ((await read()) === expected) return;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  throw new Error(`timed out waiting for ${expected}`);
}
