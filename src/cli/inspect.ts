import { createServer, type Server } from 'node:http';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { z } from 'zod';

import { loadGlobalConfig } from '../config/load.js';
import { openEventLogReadOnly } from '../event-log/open.js';
import { refused } from '../platform/errors.js';
import { resolveFactoryPaths } from '../platform/paths.js';
import type { CommandDef } from './router.js';

// SAFETY: createRequire loads the CJS express package, and this cast is the type @types/express gives that package.
const express = createRequire(import.meta.url)('express') as typeof import('express');

/** Listening inspector servers. Tests close these; the process keeps them open. */
export const openInspectServers: Server[] = [];

export interface InspectCommandOptions {
  /** Directory of built UI files. Missing is fine: JSON routes still answer. */
  uiDir?: string;
}

const LOOPBACK = '127.0.0.1';

function packageRoot(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  while (!existsSync(join(dir, 'package.json'))) {
    const parent = dirname(dir);
    if (parent === dir) return dir;
    dir = parent;
  }
  return dir;
}

function defaultUiDir(): string {
  return join(packageRoot(), 'inspector-ui');
}

/** `inspector.host` and `inspector.port` from the global file, or the defaults. Writes nothing. */
function inspectorSettings() {
  const defaults = { host: LOOPBACK, port: 0 };
  const { configPath } = resolveFactoryPaths(process.env);
  if (!existsSync(configPath)) return defaults;
  // shortcut: global file only; a repo inspector override needs git, which this command skips.
  const inspector = loadGlobalConfig({ env: process.env }).config.inspector;
  return { host: inspector?.host ?? defaults.host, port: inspector?.port ?? defaults.port };
}

function notFound(res: { status: (code: number) => { type: (value: string) => { send: (body: string) => void } } }): void {
  res.status(404).type('text/plain').send('Not found');
}

/** `..`, or a raw `%2e%2e` / `%2f` / `%5c`, which `send` would answer with 403 HTML. */
function unsafePath(raw: string): boolean {
  const path = raw.split('?')[0] ?? '';
  if (/%2e%2e|%2f|%5c/i.test(path)) return true;
  try {
    return decodeURIComponent(path).split(/[/\\]/).includes('..');
  } catch {
    return false;
  }
}

const BoundAddress = z.object({
  address: z.literal(LOOPBACK),
  port: z.int().min(0).max(65535),
});

function listen(server: Server, port: number): Promise<number> {
  return new Promise((resolveListen, reject) => {
    const onError = (error: NodeJS.ErrnoException): void => {
      server.close(() => {
        if (error.code === 'EADDRINUSE') {
          reject(refused({
            code: 'inspect_port_busy',
            message: `${LOOPBACK}:${port} is already in use.`,
            where: 'inspector.port',
            next: 'Stop the other process using that port, or set inspector.port to 0.',
          }));
          return;
        }
        reject(error);
      });
    };
    server.once('error', onError);
    server.listen(port, LOOPBACK, () => {
      server.off('error', onError);
      const bound = BoundAddress.safeParse(server.address());
      if (!bound.success) {
        server.close(() => reject(new Error('inspect listen returned no address')));
        return;
      }
      resolveListen(bound.data.port);
    });
  });
}

/** `factory inspect`: read-only page on 127.0.0.1. Never writes the event log. */
export function createInspectCommand(options: InspectCommandOptions = {}): CommandDef {
  const uiDir = options.uiDir ?? defaultUiDir();
  return {
    description: 'Serve a read-only page on 127.0.0.1.',
    skipGitCheck: true,
    run: async () => {
      const { host, port } = inspectorSettings();
      if (host !== LOOPBACK) {
        throw refused({
          code: 'inspect_host_refused',
          message: `inspector.host is ${host}. The inspector binds 127.0.0.1 only.`,
          where: 'inspector.host',
          next: 'Set inspector.host to 127.0.0.1.',
        });
      }
      const { dbPath } = resolveFactoryPaths(process.env);
      if (existsSync(dbPath)) {
        const reader = openEventLogReadOnly({ env: process.env });
        reader.close();
      }

      const app = express();
      app.disable('x-powered-by');
      app.use((req, res, next) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          res.status(405).set('Allow', 'GET, HEAD').end();
          return;
        }
        next();
      });
      // shortcut: those three JSON bodies stay empty until FAC-105; this story does not call listRuns.
      app.get('/api/runs', (_req, res) => {
        res.json({ schema_version: 1, runs: [] });
      });
      app.get('/api/runs/:id/events', (_req, res) => {
        res.json({ schema_version: 1, events: [] });
      });
      app.get('/api/runs/:id', (_req, res) => {
        res.json({ schema_version: 1, run: null });
      });
      app.use((req, res, next) => {
        if (unsafePath(req.originalUrl || req.url)) {
          notFound(res);
          return;
        }
        next();
      });
      if (existsSync(uiDir)) {
        app.use(express.static(uiDir, { index: 'index.html', dotfiles: 'deny', redirect: false, fallthrough: true }));
      }
      app.use((_req, res) => {
        notFound(res);
      });

      const server = createServer(app);
      const boundPort = await listen(server, port);
      openInspectServers.push(server);
      return { message: `http://${LOOPBACK}:${boundPort}`, data: { host: LOOPBACK, port: boundPort } };
    },
  };
}

export const inspectCommand: CommandDef = createInspectCommand();
