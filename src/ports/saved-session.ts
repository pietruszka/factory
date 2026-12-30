import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { z } from 'zod';

import { resolveFactoryPaths } from '../platform/paths.js';
import { replaceSecureFile } from '../run-folder/files.js';
import { assertSlug } from '../run-folder/path.js';

/** Playwright's `storageState`: cookies and localStorage. */
const sessionSchema = z.object({
  cookies: z.array(
    z.object({
      name: z.string(),
      value: z.string(),
      domain: z.string(),
      path: z.string(),
      expires: z.number(),
      httpOnly: z.boolean(),
      secure: z.boolean(),
      sameSite: z.enum(['Strict', 'Lax', 'None']),
    }),
  ),
  origins: z.array(z.object({ origin: z.string(), localStorage: z.array(z.object({ name: z.string(), value: z.string() })) })),
});
/** A login to the app under test. Never log it or put it in an error. */
export type SavedSession = z.infer<typeof sessionSchema>;

/** Only what the app at `url` gets: the cookies of its host, which ignore the port, and the storage of its origin. */
export function sessionFor(url: string, { cookies, origins }: SavedSession): SavedSession {
  const { hostname, origin } = new URL(url);
  return {
    // A leading dot means that subdomains get the cookie too.
    cookies: cookies.filter(({ domain }) => domain === hostname || (domain.startsWith('.') && `.${hostname}`.endsWith(domain))),
    origins: origins.filter((storage) => storage.origin === origin),
  };
}

/** One file per repo, outside the worktree and the run folders. */
const sessionPath = (env: NodeJS.ProcessEnv, repo: string): string => {
  assertSlug('repo', repo);
  return join(resolveFactoryPaths(env).cacheRoot, 'sessions', `${repo}.json`);
};

/** The saved login of `repo`. A missing or damaged file is none. */
export function readSavedSession(env: NodeJS.ProcessEnv, repo: string): SavedSession | undefined {
  const path = sessionPath(env, repo);
  try {
    return sessionSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
  } catch {
    return undefined;
  }
}

export function saveSession(env: NodeJS.ProcessEnv, repo: string, session: SavedSession): void {
  replaceSecureFile(sessionPath(env, repo), JSON.stringify(session));
}
