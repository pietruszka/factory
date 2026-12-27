import { defineConfig } from 'vitepress'
import { withMermaid } from 'vitepress-plugin-mermaid'
import { SITE_BASE, pwaHead } from './pwa.ts'

const repository = 'https://github.com/pietruszka/factory'

export default withMermaid(defineConfig({
  title: 'factory',
  description:
    'Documentation for the pietruszka/factory repository: the intended factory flow, the files in the tree, the factory command line tool, the VitePress site, and GitHub Pages publishing.',
  lang: 'en-US',
  base: SITE_BASE,
  head: pwaHead(),
  lastUpdated: true,
  sitemap: {
    // VitePress 1.6.4 does not prefix `base` onto sitemap URLs.
    // The trailing slash keeps relative page paths under /factory/.
    hostname: 'https://pietruszka.github.io/factory/',
  },
  themeConfig: {
    nav: [
      { text: 'Handbook', link: '/handbook/', activeMatch: '^/handbook/' },
      { text: 'Getting started', link: '/getting-started' },
      { text: 'Flow', link: '/flow' },
      { text: 'Architecture', link: '/architecture' },
      {
        text: 'Reference',
        items: [
          { text: 'npm scripts', link: '/reference/scripts' },
          { text: 'The factory command', link: '/reference/cli' },
          { text: 'Testing', link: '/reference/testing' },
          { text: 'Decision index (FAC-57)', link: '/reference/decisions' },
          { text: 'Recipes (FAC-57)', link: '/reference/recipes' },
          { text: 'VitePress config', link: '/reference/configuration' },
          { text: 'GitHub Pages workflow', link: '/reference/pages-workflow' },
          { text: 'CLI facts (FAC-4)', link: '/reference/cli-facts' },
          { text: 'Model IDs by role (FAC-6)', link: '/reference/models' },
          { text: 'Factory config (FAC-14)', link: '/reference/factory-config' },
          { text: 'Event log (FAC-15)', link: '/reference/event-log' },
          { text: 'Run folder (FAC-16)', link: '/reference/run-folder' },
          { text: 'Worktrees (FAC-17)', link: '/reference/worktrees' },
          { text: 'Ports (FAC-18)', link: '/reference/ports' },
          { text: 'Worker runtime (FAC-19)', link: '/reference/worker-runtime' },
          { text: 'Run state (FAC-20)', link: '/reference/run-state' },
          { text: 'Write scope (FAC-21)', link: '/reference/write-scope' },
          { text: 'Gate canaries (FAC-245)', link: '/reference/canaries' },
          { text: 'Review flow (FAC-131)', link: '/reference/review-flow' },
          { text: 'Caps and cost (FAC-22)', link: '/reference/caps' },
          { text: 'factory kill (FAC-23)', link: '/reference/kill' },
          { text: 'factory resume (FAC-24)', link: '/reference/resume' },
          { text: 'factory status (FAC-25)', link: '/reference/status' },
          { text: 'factory inspect (FAC-104)', link: '/reference/inspect' },
          { text: 'Preflight (FAC-26)', link: '/reference/preflight' },
          { text: 'factory clean (FAC-27)', link: '/reference/clean' },
          { text: 'Sandbox and dev-init (FAC-28)', link: '/reference/sandbox' },
          { text: 'CLI test run report (FAC-8)', link: '/reference/cli-test-run-report' },
          { text: 'M2 exit report (FAC-81)', link: '/reference/m2-exit-report' },
          { text: 'M3 exit report (FAC-134)', link: '/reference/m3-exit-report' },
        ],
      },
    ],
    sidebar: {
      '/handbook/': [
        {
          text: 'Handbook',
          items: [
            { text: 'What factory is', link: '/handbook/' },
            { text: 'Install and first run', link: '/handbook/install' },
            { text: 'Core concepts', link: '/handbook/concepts' },
            { text: 'Run lifecycle', link: '/handbook/run-lifecycle' },
            { text: 'Daily workflow', link: '/handbook/workflow' },
            { text: 'The inspector', link: '/handbook/inspector' },
            { text: 'Costs and configuration', link: '/handbook/costs-and-config' },
            { text: 'When things go wrong', link: '/handbook/troubleshooting' },
            { text: 'Glossary and FAQ', link: '/handbook/glossary' },
          ],
        },
      ],
      '/': [
      {
        text: 'Guide',
        items: [
          { text: 'Getting started', link: '/getting-started' },
          { text: 'End-to-end flow', link: '/flow' },
          { text: 'Architecture', link: '/architecture' },
          { text: 'Agent runbook', link: '/agent-runbook' },
        ],
      },
      {
        text: 'Reference',
        items: [
          { text: 'npm scripts', link: '/reference/scripts' },
          { text: 'The factory command', link: '/reference/cli' },
          { text: 'Testing', link: '/reference/testing' },
          { text: 'Lint (FAC-83)', link: '/reference/lint' },
          { text: 'Router (FAC-70)', link: '/reference/router' },
          { text: 'Plan contract (FAC-71)', link: '/reference/plan-contract' },
          { text: 'Decision index (FAC-57)', link: '/reference/decisions' },
          { text: 'Recipes (FAC-57)', link: '/reference/recipes' },
          { text: 'VitePress config', link: '/reference/configuration' },
          { text: 'GitHub Pages workflow', link: '/reference/pages-workflow' },
          { text: 'CLI facts (FAC-4)', link: '/reference/cli-facts' },
          { text: 'Model IDs by role (FAC-6)', link: '/reference/models' },
          { text: 'Factory config (FAC-14)', link: '/reference/factory-config' },
          { text: 'Event log (FAC-15)', link: '/reference/event-log' },
          { text: 'Run folder (FAC-16)', link: '/reference/run-folder' },
          { text: 'Worktrees (FAC-17)', link: '/reference/worktrees' },
          { text: 'Ports (FAC-18)', link: '/reference/ports' },
          { text: 'Worker runtime (FAC-19)', link: '/reference/worker-runtime' },
          { text: 'Run state (FAC-20)', link: '/reference/run-state' },
          { text: 'Write scope (FAC-21)', link: '/reference/write-scope' },
          { text: 'Gate canaries (FAC-245)', link: '/reference/canaries' },
          { text: 'Code gates (FAC-75)', link: '/reference/gates' },
          { text: 'Verifiers (FAC-76)', link: '/reference/verifiers' },
          { text: 'Review (FAC-77)', link: '/reference/review' },
          { text: 'Caps and cost (FAC-22)', link: '/reference/caps' },
          { text: 'factory kill (FAC-23)', link: '/reference/kill' },
          { text: 'factory resume (FAC-24)', link: '/reference/resume' },
          { text: 'factory status (FAC-25)', link: '/reference/status' },
          { text: 'factory inspect (FAC-104)', link: '/reference/inspect' },
          { text: 'Preflight (FAC-26)', link: '/reference/preflight' },
          { text: 'factory clean (FAC-27)', link: '/reference/clean' },
          { text: 'Sandbox and dev-init (FAC-28)', link: '/reference/sandbox' },
          { text: 'CLI test run report (FAC-8)', link: '/reference/cli-test-run-report' },
          { text: 'M2 exit report (FAC-81)', link: '/reference/m2-exit-report' },
          { text: 'M3 exit report (FAC-134)', link: '/reference/m3-exit-report' },
        ],
      },
    ],
    },
    search: {
      provider: 'local',
    },
    editLink: {
      pattern: `${repository}/edit/main/docs/:path`,
      text: 'Edit this page on GitHub',
    },
    socialLinks: [{ icon: 'github', link: repository }],
    footer: {
      message: 'No license file is present in this repository.',
    },
    outline: { level: [2, 3] },
  },
}))
