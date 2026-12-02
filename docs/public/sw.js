// CACHE_VERSION is the installed cache generation. Bump it when a cache-first
// URL keeps the same path and must be replaced (the icons, the manifest, the
// favicon), or when installed copies should drop saved pages. Activate deletes
// caches named factory-* that are not this generation. Caches for other apps
// on this origin, including kb-wiki-*, stay.
const CACHE_VERSION = '1';
const CACHE_PREFIX = 'factory-';
const SHELL_CACHE = `${CACHE_PREFIX}shell-${CACHE_VERSION}`;
const PAGES_CACHE = `${CACHE_PREFIX}pages-${CACHE_VERSION}`;
const ASSETS_CACHE = `${CACHE_PREFIX}assets-${CACHE_VERSION}`;
const RUNTIME_CACHE = `${CACHE_PREFIX}runtime-${CACHE_VERSION}`;
const CURRENT_CACHES = [SHELL_CACHE, PAGES_CACHE, ASSETS_CACHE, RUNTIME_CACHE];

// The page registers this worker with scope BASE_URL (/factory/). Anything
// outside that scope is ignored, so a second app on this origin is untouched.
function scopePath() {
  const path = new URL(self.registration.scope).pathname;
  return path.endsWith('/') ? path : `${path}/`;
}

function scopeHref() {
  const url = new URL(self.registration.scope);
  if (!url.pathname.endsWith('/')) url.pathname = `${url.pathname}/`;
  return url.href;
}

function inScope(url) {
  if (url.origin !== self.location.origin) return false;
  const scope = scopePath();
  return url.pathname === scope.slice(0, -1) || url.pathname.startsWith(scope);
}

function isDevAsset(pathname) {
  return pathname.includes('/@vite/') || pathname.includes('/@fs/') || pathname.includes('/@id/');
}

function isDevDocument(html) {
  return /<script[^>]+src=["'][^"']*\/@vite\//i.test(html);
}

function isImmutableAsset(pathname) {
  const scope = scopePath();
  return pathname.startsWith(`${scope}assets/`);
}

async function store(cache, url) {
  const response = await fetch(url, { cache: 'reload' });
  if (!response || !response.ok) {
    throw new Error(`factory precache failed for ${url}`);
  }
  const type = response.headers.get('content-type') || '';
  const textual = type.includes('text/html') || type.includes('text/css');
  const body = textual ? await response.clone().text() : '';
  if (type.includes('text/html') && isDevDocument(body)) {
    throw new Error(`factory precache refused the dev server for ${url}`);
  }
  await cache.put(url, response);
  return { type, body, url };
}

async function storeAliases(cache, urls) {
  let saved = null;
  let failure = null;
  for (const url of urls) {
    try {
      saved = await store(cache, url);
      break;
    } catch (error) {
      failure = error;
    }
  }
  if (!saved) throw failure || new Error('factory precache failed');
  const cached = await cache.match(saved.url);
  if (cached) {
    for (const url of urls) {
      if (url !== saved.url) await cache.put(url, cached.clone());
    }
  }
  return saved;
}

function linkedAssetUrls(html, pageUrl) {
  const found = [];
  const pattern = /\s(?:href|src)\s*=\s*["']([^"']+)["']/gi;
  let match = pattern.exec(html);
  while (match) {
    const absolute = resolveAsset(match[1], pageUrl);
    if (absolute && isImmutableAsset(absolute.pathname)) found.push(absolute.href);
    match = pattern.exec(html);
  }
  return found;
}

function cssAssetUrls(css, pageUrl) {
  const found = [];
  const pattern = /url\(\s*(['"]?)([^'")]+)\1\s*\)/g;
  let match = pattern.exec(css);
  while (match) {
    const absolute = resolveAsset(match[2], pageUrl);
    if (absolute) found.push(absolute.href);
    match = pattern.exec(css);
  }
  return found;
}

function resolveAsset(value, pageUrl) {
  const trimmed = value.trim();
  if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('#')) return null;
  try {
    const url = new URL(trimmed, pageUrl);
    return inScope(url) ? url : null;
  } catch {
    return null;
  }
}

async function precache() {
  const cache = await caches.open(SHELL_CACHE);
  const root = scopeHref();
  const saved = [];
  saved.push(await storeAliases(cache, [root, new URL('index.html', root).href]));
  saved.push(
    await storeAliases(cache, [new URL('offline/', root).href, new URL('offline/index.html', root).href]),
  );
  for (const path of [
    'manifest.webmanifest',
    'favicon.svg',
    'icons/icon-192.png',
    'icons/icon-512.png',
    'icons/icon-maskable-512.png',
    'icons/apple-touch-icon.png',
  ]) {
    saved.push(await store(cache, new URL(path, root).href));
  }

  const seen = new Set(saved.map((entry) => entry.url));
  const extras = [];
  for (const entry of saved) {
    if (!entry.type.includes('text/html')) continue;
    for (const asset of linkedAssetUrls(entry.body, entry.url)) {
      if (!seen.has(asset)) extras.push(asset);
    }
  }
  for (const asset of extras) {
    if (seen.has(asset)) continue;
    seen.add(asset);
    try {
      const stored = await store(cache, asset);
      if (!stored.type.includes('text/css')) continue;
      for (const nested of cssAssetUrls(stored.body, stored.url)) {
        if (seen.has(nested)) continue;
        seen.add(nested);
        try {
          await store(cache, nested);
        } catch {
          // A missing font should not block installation.
        }
      }
    } catch {
      // Hashed assets are also filled by the cache-first fetch path.
    }
  }
}

async function networkFirstPage(request) {
  const cache = await caches.open(PAGES_CACHE);
  try {
    const response = await fetch(request);
    const type = response.headers.get('content-type') || '';
    if (response.ok && type.includes('text/html')) {
      const html = await response.clone().text();
      if (isDevDocument(html)) return response;
    }
    if (response.ok) await cache.put(request, response.clone());
    return response;
  } catch {
    const cached = (await cache.match(request)) || (await caches.match(request));
    if (cached) return cached;
    return offlineFallback(request.url);
  }
}

// VitePress reads the address when it hydrates. Serving the offline document
// at another URL paints the 404, so move the address to /offline/ first.
async function offlineFallback(requestUrl) {
  const root = scopeHref();
  const offlineUrl = new URL('offline/', root);
  const indexUrl = new URL('offline/index.html', root);
  const offline = (await caches.match(offlineUrl.href)) || (await caches.match(indexUrl.href));
  if (!offline) {
    return new Response('Offline', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
  let pathname = '';
  try {
    pathname = new URL(requestUrl).pathname;
  } catch {
    pathname = '';
  }
  if (pathname === offlineUrl.pathname || pathname === indexUrl.pathname) return offline;
  const html = await offline.text();
  const script = `<script>history.replaceState(null,"","${offlineUrl.pathname}")</script>`;
  const body = html.includes('<head>') ? html.replace('<head>', `<head>${script}`) : script + html;
  return new Response(body, {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;
  try {
    const response = await fetch(request);
    if (response && response.ok) await cache.put(request, response.clone());
    return response;
  } catch (error) {
    const fallback = await caches.match(request);
    if (fallback) return fallback;
    throw error;
  }
}

async function staleWhileRevalidate(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = (await cache.match(request)) || (await caches.match(request));
  const refresh = fetch(request)
    .then(async (response) => {
      if (response && response.ok) await cache.put(request, response.clone());
      return response;
    })
    .catch(() => cached || new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }));
  return cached || refresh;
}

self.addEventListener('install', (event) => {
  event.waitUntil(precache().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && !CURRENT_CACHES.includes(key))
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }
  if (!inScope(url) || isDevAsset(url.pathname)) return;
  if (url.pathname === `${scopePath()}sw.js`) return;

  if (request.mode === 'navigate') {
    event.respondWith(networkFirstPage(request));
    return;
  }
  if (isImmutableAsset(url.pathname)) {
    event.respondWith(cacheFirst(request, ASSETS_CACHE));
    return;
  }
  event.respondWith(staleWhileRevalidate(request, RUNTIME_CACHE));
});
