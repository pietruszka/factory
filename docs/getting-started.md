---
title: Getting started
description: Clone the factory repository and run the documentation site locally.
---

# Getting started

The `factory` CLI is the M1 foundation (`version`, `help`, `status`, `abandon`, `kill`, `resume`, `clean`, `dev-init`, `dev-approve`); `npm run build` produces it in `dist/`. The commands in `package.json` build and serve this documentation site, and check and test the TypeScript code under `src/` (see [npm scripts](/reference/scripts) and [Testing](/reference/testing)).

## Access

[pietruszka/factory](https://github.com/pietruszka/factory) is a public repository. `git clone` does not require a GitHub account. Pushing still requires write access.

## Prerequisites

- Git
- Node.js 22.13 or newer. This matches the `engines` field in `package.json` and the start-up check in the command line tool. The Pages workflow pins Node.js 22, which is the version used to verify `docs:build` locally.
- npm, which ships with Node.js.

npm is the package manager because the repository had no lockfile when these docs were added. Dependencies are locked in `package-lock.json`. Do not add a second lockfile.

## Clone and install

```sh
git clone https://github.com/pietruszka/factory.git
cd factory
npm ci
```

`npm ci` installs the tree from the lockfile and fails if `package.json` and `package-lock.json` disagree. Direct dev dependencies are `vitepress` at 1.6.4 (the latest stable 1.x release; VitePress 2 is still a prerelease and is not used here), `mermaid` at 11.17.2, and `vitepress-plugin-mermaid` at 2.0.17. The Mermaid packages render the diagrams on [End-to-end flow](/flow). GitHub renders those same fences without them.

`npm install` is the command to use when you change dependencies. Commit the updated lockfile with that change.

## Edit the site locally

```sh
npm run docs:dev
```

The dev server prints a local URL. Because `base` is `/factory/`, open the site under that path. On the default port that is `http://localhost:5173/factory/`.

The dev server reloads when you save a Markdown file under `docs/`. It does not deploy anywhere.

## Build and preview the production site

```sh
npm run docs:build
npm run docs:preview
```

`docs:build` writes static files to `docs/.vitepress/dist` and exits with an error if an internal link has no matching page. `docs:preview` serves that directory. On the default port, open `http://localhost:4173/factory/`.

Both `docs/.vitepress/dist` and `docs/.vitepress/cache` are listed in `.gitignore`. Leave them untracked.

## Install the site

The published site can be installed as an app. Its `id`, scope and start URL are `/factory/`, so it does not share a service worker or caches with kb-wiki on the same host. Activation deletes only caches named `factory-*`.

`npm run docs:dev` does not register the worker: the page sees the Vite client (`/@vite/`) and skips registration. `npm run docs:preview` after `docs:build` does register it, and so does <https://pietruszka.github.io/factory/>.

On desktop, open the site in Chrome. Use the install icon in the address bar and confirm. The app opens in its own window. To remove it, open the app menu and choose **Uninstall factory**, or open `chrome://apps`, right-click the icon and remove it.

On a phone, after the site is published:

1. Android, Chrome. Open <https://pietruszka.github.io/factory/>. Use the install prompt, or the browser menu, and choose **Install app**. To uninstall, long-press the icon, open **App info**, and uninstall.
2. iPhone, Safari. Open the same URL. Tap **Share**, then **Add to Home Screen**. To remove it, long-press the home screen icon and choose **Remove App**.

A page you have already opened still opens with the network off. An address you have never opened shows [You are offline.](/offline/). That page is not in the nav or the sidebar. Local search skips it (`search: false` in its front matter). A full navigation is what shows that page, and the address becomes `/factory/offline/`. A click inside the already open app fetches hashed files under `/factory/assets/` instead. Chrome’s Offline checkbox can still reach a preview on localhost, so an unknown path then shows the site 404. Stop the preview process to see the offline page.

Bump `CACHE_VERSION` at the top of `docs/public/sw.js` when a cache-first URL that does not change its path must be replaced. The icons, the manifest and the favicon are those URLs. Files under `/factory/assets/` change path when their contents change. Edit `docs/public/favicon.svg`, run `npm run icons`, and commit the PNGs the script writes.

## Where to edit

| Change | File |
| --- | --- |
| Page content | `docs/**/*.md` |
| Title, nav, sidebar, search, edit link, base path, install head tags | `docs/.vitepress/config.ts` and `docs/.vitepress/pwa.ts` |
| Manifest, service worker, favicon, icons | `docs/public/` |
| Icon PNGs | `docs/public/favicon.svg`, then `npm run icons` |
| Install and scripts | `package.json` and `package-lock.json` |
| Publish pipeline | `.github/workflows/docs.yml` |
| GitHub landing page | `README.md` |

Guide and reference pages have an "Edit this page on GitHub" link. It opens the editor on `main` for people who can push to the repository. The link is not a public edit form. The home page uses the home layout, which does not render that link. Edit `docs/index.md` directly for home-page changes.

## Next

Read [Architecture](/architecture) for the file tree and the publishing pipeline. The intended product flow is [End-to-end flow](/flow). Script flags and ports are in [npm scripts](/reference/scripts).
