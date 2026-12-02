/** Published site base. The manifest, the worker scope and the head tags all use this. */
export const SITE_BASE = '/factory/'

const THEME_DARK = '#1b1b1f'
const THEME_LIGHT = '#ffffff'

/** Scope string the page passes to `navigator.serviceWorker.register`. */
export function serviceWorkerScope(base: string = SITE_BASE): string {
  if (base === '' || base === '/') return '/'
  return base.endsWith('/') ? base : `${base}/`
}

/**
 * Registers `sw.js` on load, with scope equal to the site base (`/factory/`).
 * The Vite dev server is skipped so `npm run docs:dev` does not install a worker.
 * `npm run docs:preview` and the published site do not serve `/@vite/`, so they register.
 */
export function serviceWorkerRegisterScript(base: string = SITE_BASE): string {
  const scope = serviceWorkerScope(base)
  return `window.addEventListener('load', () => {
  if (!('serviceWorker' in navigator)) return;
  if (document.querySelector('script[src*="/@vite/"]')) return;
  const scope = ${JSON.stringify(scope)};
  navigator.serviceWorker.register(scope + 'sw.js', { scope: scope }).catch((error) => {
    console.error('factory service worker failed to register', error);
  });
});`
}

type HeadAttrs = Record<string, string>
type HeadTag = [string, HeadAttrs] | [string, HeadAttrs, string]

/** Head tags for every docs page. Paths already include the site base. */
export function pwaHead(base: string = SITE_BASE): HeadTag[] {
  const scope = serviceWorkerScope(base)
  return [
    ['link', { rel: 'icon', href: `${scope}favicon.svg`, type: 'image/svg+xml' }],
    ['link', { rel: 'manifest', href: `${scope}manifest.webmanifest` }],
    ['link', { rel: 'apple-touch-icon', href: `${scope}icons/apple-touch-icon.png` }],
    ['meta', { name: 'theme-color', content: THEME_DARK, media: '(prefers-color-scheme: dark)' }],
    ['meta', { name: 'theme-color', content: THEME_LIGHT, media: '(prefers-color-scheme: light)' }],
    ['meta', { name: 'apple-mobile-web-app-capable', content: 'yes' }],
    ['meta', { name: 'mobile-web-app-capable', content: 'yes' }],
    ['meta', { name: 'apple-mobile-web-app-title', content: 'factory' }],
    ['script', {}, serviceWorkerRegisterScript(base)],
  ]
}
