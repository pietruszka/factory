const REGEXP_SPECIAL = /[.+^${}()|[\]\\]/;

/**
 * The regular expression of one glob, matched against a whole worktree path with `/` separators.
 * `*` is any run of characters inside one path segment, `?` is one character inside a segment,
 * `**` is any run of characters across segments, and `**` followed by `/` also matches no segment
 * at all (`a/**` + `/b` matches `a/b`). Everything else is literal. A trailing `/` means the whole folder.
 */
function globToRegExp(glob: string): RegExp {
  const pattern = glob.endsWith('/') ? `${glob}**` : glob;
  let source = '';
  for (let i = 0; i < pattern.length; ) {
    if (pattern.startsWith('**/', i)) {
      source += '(?:.*/)?';
      i += 3;
    } else if (pattern.startsWith('**', i)) {
      source += '.*';
      i += 2;
    } else {
      const char = pattern.charAt(i);
      source += char === '*' ? '[^/]*' : char === '?' ? '[^/]' : REGEXP_SPECIAL.test(char) ? `\\${char}` : char;
      i += 1;
    }
  }
  return new RegExp(`^${source}$`, 's');
}

/** True when the worktree-relative `path` matches at least one glob. Not for the prefix overlap of `allowed_paths`. */
export function matchesAnyGlob(path: string, globs: readonly string[]): boolean {
  return globs.some((glob) => globToRegExp(glob).test(path));
}

/** Why `glob` can never match a worktree path. One trailing `/` is the folder form, so that empty segment is dropped. */
export function globProblem(glob: string): string | undefined {
  if (glob.includes('\\')) return `"${glob}" contains a backslash; write it with "/" separators`;
  if (glob.startsWith('/')) return `"${glob}" starts with "/"; write it relative to the worktree`;
  const segments = glob.split('/');
  if (segments.at(-1) === '') segments.pop();
  const bad = segments.find((segment) => segment === '' || segment === '.' || segment === '..');
  if (bad === undefined) return undefined;
  const why = bad === '' ? 'an empty segment' : `a "${bad}" segment`;
  return `"${glob}" has ${why}; write it relative to the worktree`;
}

/**
 * True when every path `glob` matches is also matched by one entry of `outer`. Each wildcard is tried empty and as long
 * text no entry can spell out, so only a wildcard at least as wide covers it.
 * shortcut: a glob that only several entries cover together is refused, upgrade when a real plan needs it.
 */
export function globInside(glob: string, outer: readonly string[]): boolean {
  const pattern = glob.endsWith('/') ? `${glob}**` : glob;
  const segment = '\0'.repeat(20);
  const deep = `${segment}/`.repeat(20);
  const samples = [
    pattern.replaceAll('**/', deep).replaceAll('**', deep + segment).replaceAll('*', segment).replaceAll('?', '\0'),
    pattern.replaceAll('**/', '').replaceAll('*', '').replaceAll('?', '\0'),
  ];
  return outer.some((entry) => samples.every((sample) => matchesAnyGlob(sample, [entry])));
}
