import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { resolveConfig } from 'vitepress';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));

interface SidebarItem {
  link?: string;
  items?: SidebarItem[];
}

/** Every link in a sidebar group, in walk order. */
function linksOf(items: readonly SidebarItem[] | undefined): string[] {
  if (items === undefined) return [];
  return items.flatMap((item) => [...(item.link === undefined ? [] : [item.link]), ...linksOf(item.items)]);
}

/** The sidebar route for one file in docs/handbook/. */
function routeOf(name: string): string {
  return name === 'index.md' ? '/handbook/' : `/handbook/${name.slice(0, -'.md'.length)}`;
}

test('every handbook page is in the sidebar and links to a reference page', async () => {
  const dir = join(repoRoot, 'docs', 'handbook');
  const pages = readdirSync(dir).filter((name) => name.endsWith('.md')).sort();
  const expected = pages.map(routeOf).sort();

  const site = await resolveConfig(join(repoRoot, 'docs'), 'build');
  const sidebar = site.userConfig.themeConfig?.sidebar;
  expect(Array.isArray(sidebar)).toBe(false);
  const keyed = sidebar as Record<string, SidebarItem[]>;

  expect(linksOf(keyed['/handbook/']).sort()).toEqual(expected);
  const rest = linksOf(keyed['/']);
  expect(rest).toContain('/getting-started');
  expect(rest).toContain('/reference/cli');

  for (const name of pages) {
    const text = readFileSync(join(dir, name), 'utf8');
    expect(text, name).toMatch(/\]\(\/reference\//);
  }
}, 30_000);
