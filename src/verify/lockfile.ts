import { parse as parseYaml } from 'yaml';
import { z } from 'zod';

/** The lockfiles the check reads, matched by file name at any depth. */
export const LOCKFILES: readonly string[] = ['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock'];

interface Entry {
  /** The package name. */
  name: string;
  /** Everything the lockfile says about the entry. Any difference is a change. */
  value: string;
  deps: readonly string[];
}

type Entries = Map<string, Entry>;

const ranges = z.record(z.string(), z.json()).optional();
/** A package entry or a manifest. Fields not listed here are kept, so a change to any of them is seen. */
const block = z.looseObject({ dependencies: ranges, devDependencies: ranges, optionalDependencies: ranges, peerDependencies: ranges });
const blocks = z.record(z.string(), block);
const npmFile = z.object({ packages: blocks });
const pnpmFile = block.extend({
  lockfileVersion: z.union([z.string(), z.number()]),
  importers: blocks.optional(),
  packages: blocks.optional(),
  snapshots: blocks.optional(),
});
type Block = z.infer<typeof block>;

const DIRECT = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'] as const;

/** Peers are left out: bumping a package is no reason to move what it only expects beside it. */
function addPackage(entries: Entries, key: string, name: string, raw: Block): void {
  const deps = Object.keys({ ...raw.dependencies, ...raw.optionalDependencies });
  entries.set(key, { name, value: JSON.stringify(raw), deps });
}

/** A root or workspace manifest: one entry per direct dependency, so a changed range is named. */
function addManifest(entries: Entries, key: string, raw: Block): void {
  for (const group of DIRECT) {
    for (const [name, range] of Object.entries(raw[group] ?? {})) {
      entries.set(`${key} ${group} ${name}`, { name, value: JSON.stringify(range), deps: [] });
    }
  }
}

function npmEntries(text: string): Entries {
  const entries: Entries = new Map();
  // lockfileVersion 1 has no `packages`, so it does not parse.
  for (const [key, raw] of Object.entries(npmFile.parse(JSON.parse(text)).packages)) {
    const at = key.lastIndexOf('node_modules/');
    if (at < 0) addManifest(entries, key, raw);
    else addPackage(entries, key, key.slice(at + 'node_modules/'.length), raw);
  }
  return entries;
}

/** The name in `name@version`, `@scope/name@npm:range` or `/name@version(peer)`. */
function specName(spec: string): string | undefined {
  const bare = spec.replace(/^\//, '');
  const at = bare.indexOf('@', 1);
  return at < 0 ? undefined : bare.slice(0, at);
}

function pnpmEntries(text: string): Entries | undefined {
  const doc = pnpmFile.parse(parseYaml(text));
  const entries: Entries = new Map();
  // Without a workspace, older files keep the direct dependencies at the top level.
  for (const [key, raw] of Object.entries(doc.importers ?? { '.': doc })) addManifest(entries, key, raw);
  for (const section of ['packages', 'snapshots'] as const) {
    for (const [key, raw] of Object.entries(doc[section] ?? {})) {
      const name = specName(key);
      if (name === undefined) return undefined;
      addPackage(entries, `${section} ${key}`, name, raw);
    }
  }
  return entries;
}

function berryEntries(text: string): Entries | undefined {
  const entries: Entries = new Map();
  for (const [key, raw] of Object.entries(blocks.parse(parseYaml(text)))) {
    if (key === '__metadata') continue;
    const name = specName(key);
    if (name === undefined) return undefined;
    if (key.includes('@workspace:')) addManifest(entries, key, raw);
    else addPackage(entries, key, name, raw);
  }
  return entries;
}

/** Yarn 1 has its own format: a header of specs, then indented fields. */
function classicEntries(text: string): Entries | undefined {
  const entries: Entries = new Map();
  for (const block of text.split(/\r?\n\s*\r?\n/)) {
    const [header, ...lines] = block.split(/\r?\n/).filter((line) => line.trim() !== '' && !line.startsWith('#'));
    if (header === undefined) continue;
    const name = header.endsWith(':') && !header.startsWith(' ') ? specName(header.replace(/^"/, '')) : undefined;
    if (name === undefined) return undefined;
    const deps: string[] = [];
    let listing = false;
    for (const line of lines) {
      if (!line.startsWith('    ')) listing = /^ {2}(?:optionalD|d)ependencies:$/.test(line);
      else if (listing) deps.push(line.trim().split(' ')[0]?.replace(/"/g, '') ?? '');
    }
    entries.set(header, { name, value: lines.join('\n'), deps });
  }
  return entries;
}

/** Undefined when the file cannot be read as that lockfile. No file is no entries. */
function entriesOf(path: string, text: string | undefined): Entries | undefined {
  if (text === undefined) return new Map();
  try {
    if (path.endsWith('package-lock.json')) return npmEntries(text);
    if (path.endsWith('pnpm-lock.yaml')) return pnpmEntries(text);
    return text.includes('__metadata:') ? berryEntries(text) : classicEntries(text);
  } catch {
    return undefined;
  }
}

/** The text under the `Goal` heading; the first paragraph when the plan has none. */
function goalOf(plan: string): string {
  const body = plan.replace(/^---\n[\s\S]*?\n---\n/, '');
  const goal = /^#{1,6}[ \t]+Goal[ \t]*$\n([\s\S]*?)(?=^#|(?![\s\S]))/m.exec(body)?.[1];
  return goal ?? body.split('\n\n').find((part) => part.trim() !== '' && !part.trim().startsWith('#')) ?? '';
}

/** A whole package name: `eslint` is not in `eslint-plugin-x` or `eslint.config.js`. */
function mentions(text: string, name: string): boolean {
  const escaped = name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?<![\\w@/.-])${escaped}(?![\\w/-]|\\.\\w)`).test(text.toLowerCase());
}

/** The named packages that both the ticket and the plan goal mention, and everything they depend on in any version. */
// shortcut: a name the text only mentions ("keep vitest") counts too; read a structured list when the plan has one.
function intendedPackages(maps: readonly Entries[], ticket: string, goal: string): Set<string> {
  const deps = new Map<string, string[]>();
  for (const entries of maps) {
    for (const entry of entries.values()) deps.set(entry.name, [...(deps.get(entry.name) ?? []), ...entry.deps]);
  }
  const intended = new Set([...deps.keys()].filter((name) => mentions(ticket, name) && mentions(goal, name)));
  // A Set visits what is added while it is being walked.
  for (const name of intended) {
    for (const dep of deps.get(name) ?? []) intended.add(dep);
  }
  return intended;
}

export interface LockfileChange {
  path: string;
  /** Text at the base commit; undefined when the file is new. */
  base: string | undefined;
  /** Text in the worktree; undefined when the file is gone, null when it is not a regular file. */
  now: string | undefined | null;
}

interface LockfileRow {
  item: string;
  ok: boolean;
  note?: string;
}

/** One row per changed lockfile: every added, removed or changed entry must belong to an intended package. */
export function lockfileCheck(input: { files: readonly LockfileChange[]; ticket: string; plan: string }): LockfileRow[] {
  if (input.files.length === 0) return [{ item: 'lockfile', ok: true, note: 'lockfile unchanged' }];
  const goal = goalOf(input.plan);
  return input.files.map(({ path, base, now }): LockfileRow => {
    const before = entriesOf(path, base);
    const after = now === null ? undefined : entriesOf(path, now);
    if (before === undefined || after === undefined) return { item: path, ok: false, note: 'cannot read this lockfile' };
    const intended = intendedPackages([before, after], input.ticket, goal);
    const other = new Set<string>();
    for (const key of new Set([...before.keys(), ...after.keys()])) {
      const [old, next] = [before.get(key), after.get(key)];
      const name = (next ?? old)?.name;
      if (old?.value !== next?.value && name !== undefined && !intended.has(name)) other.add(name);
    }
    return other.size === 0 ? { item: path, ok: true } : { item: path, ok: false, note: `unintended packages: ${[...other].sort().join(', ')}` };
  });
}
