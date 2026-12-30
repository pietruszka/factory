import { createServer, type Server } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Response } from 'express';
import { z } from 'zod';

import { loadGlobalConfig } from '../config/load.js';
import { openEventLogReadOnly, type EventLogReadOnly } from '../event-log/open.js';
import { readListView, type ListView } from '../inspect/list-view.js';
import { readExplorer, readExplorerVideo } from '../inspect/explorer.js';
import { readGateEvidence } from '../inspect/gates.js';
import { readEvents, readRun } from '../inspect/read.js';
import { readMockupPng } from '../inspect/refine-step.js';
import { readRefinement, readRefinementPng } from '../inspect/refinement.js';
import { CONVERSATION_POLL_MS, pollConversation, readConversation } from '../inspect/conversation.js';
import { readScreenshotFile, readScreenshots } from '../inspect/screenshots.js';
import { readStep } from '../inspect/step.js';
import { createSystemDeps, type Deps } from '../platform/deps.js';
import { FactoryError, refused } from '../platform/errors.js';
import { resolveFactoryPaths } from '../platform/paths.js';
import { createPosixListenerLookup, type ListenerLookup } from '../ports/listener.js';
import { createPosixProcessTable, type ProcessTable } from '../ports/process-table.js';
import { parseAttempt, SHOT_FILE } from '../run-folder/step-artifacts.js';
import type { CommandDef } from './router.js';

// SAFETY: createRequire loads the CJS express package, and this cast is the type @types/express gives that package.
const express = createRequire(import.meta.url)('express') as typeof import('express');

/** Listening inspector servers. Tests close these; the process keeps them open. */
export const openInspectServers: Server[] = [];

export interface InspectCommandOptions {
  /** Directory of built UI files. Missing is fine: JSON routes still answer. */
  uiDir?: string;
  /** Live-process check for `stale`. Tests pass a fake table. */
  processTable?: ProcessTable;
  /** Clock for the 7-day tile. Tests pass a fake clock. */
  deps?: Deps;
  /** `server.factory_version`. Tests pass this so they do not read `package.json`. */
  factoryVersion?: string;
  /** Who holds a busy port. Tests pass a scripted lookup. The default asks `lsof` and does not stop anything. */
  listeners?: ListenerLookup;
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

/** `inspector.host`, `inspector.port` and `inspector.editor` from the global file, or the defaults. Writes nothing. */
function inspectorSettings() {
  const defaults = { host: LOOPBACK, port: 0, editor: 'vscode' };
  const { configPath } = resolveFactoryPaths(process.env);
  if (!existsSync(configPath)) return defaults;
  // shortcut: global file only; a repo inspector override needs git, which this command skips.
  const inspector = loadGlobalConfig({ env: process.env }).config.inspector;
  return {
    host: inspector?.host ?? defaults.host,
    port: inspector?.port ?? defaults.port,
    editor: inspector?.editor ?? defaults.editor,
  };
}

function notFound(res: { status: (code: number) => { type: (value: string) => { send: (body: string) => void } } }): void {
  res.status(404).type('text/plain').send('Not found');
}

/** `send` answers a byte range, so a video can be sought. */
function sendLocal(res: Response, path: string, type: 'image/png' | 'video/webm'): void {
  res.setHeader('Content-Type', type);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  // `send` treats every segment of an absolute path as a dotfile check. A home under `.factory` would 404.
  res.sendFile(basename(path), { root: dirname(path) }, (error) => {
    if (error === undefined || res.headersSent) return;
    // A range past the end of the file. `send` has set Content-Range.
    if ('status' in error && error.status === 416) res.status(416).end();
    else notFound(res);
  });
}

/** A screenshot file segment that is not `NN.png` is 400 before the route normalizes `..`. */
function rejectShotName(rawUrl: string): boolean {
  const raw = rawUrl.split('?')[0] ?? '';
  const match = /\/steps\/[^/]+\/[^/]+\/screenshots\/([^?#]*)/.exec(raw);
  if (match === null) return false;
  let name = match[1] ?? '';
  try {
    name = decodeURIComponent(name);
  } catch {
    return true;
  }
  return !SHOT_FILE.test(name);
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

function listen(server: Server, port: number, listeners: ListenerLookup): Promise<number> {
  return new Promise((resolveListen, reject) => {
    const onError = (error: NodeJS.ErrnoException): void => {
      server.close(() => {
        void (async () => {
          if (error.code !== 'EADDRINUSE') {
            reject(error);
            return;
          }
          let holder: { pid: number; command: string } | undefined;
          try {
            holder = await listeners.holder(port);
          } catch {
            holder = undefined;
          }
          const who = holder === undefined ? '' : ` by pid ${holder.pid} (${holder.command})`;
          reject(refused({
            code: 'inspect_port_busy',
            message: `${LOOPBACK}:${port} is already in use${who}.`,
            where: 'inspector.port',
            next: 'Stop the other process using that port, or set inspector.port to 0.',
          }));
        })().catch(reject);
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
const EMPTY_LIST: ListView = { schema_version: 1, runs: [], active: { count: 0 }, week: { count: 0, cost: '\u2013' } };
const EMPTY_GATES = {
  schema_version: 1 as const,
  gates: [],
  verifiers: [],
  frozen_paths: [],
  ac_map: [],
  gaps: [],
};

function packageVersion(): string {
  const parsed: unknown = JSON.parse(readFileSync(join(packageRoot(), 'package.json'), 'utf8'));
  const version = z.object({ version: z.string().min(1) }).safeParse(parsed);
  return version.success ? version.data.version : '0.0.0';
}

function dbSchemaVersion(reader: EventLogReadOnly): number | null {
  const version = Number(reader.query("SELECT value FROM meta WHERE key = 'schema_version'")[0]?.value);
  return Number.isInteger(version) && version >= 0 ? version : null;
}

function serverInfo(server: Server, reader: EventLogReadOnly | undefined, factoryVersion: string, editor: string) {
  const bound = BoundAddress.safeParse(server.address());
  return {
    host: LOOPBACK,
    port: bound.success ? bound.data.port : 0,
    factory_version: factoryVersion,
    db_schema_version: reader === undefined ? null : dbSchemaVersion(reader),
    poll_interval_ms: 1000,
    editor,
  };
}

export function createInspectCommand(options: InspectCommandOptions = {}): CommandDef {
  const uiDir = options.uiDir ?? defaultUiDir();
  const deps = options.deps ?? createSystemDeps();
  return {
    description: 'Serve a read-only page on 127.0.0.1.',
    skipGitCheck: true,
    run: async () => {
      const { host, port, editor } = inspectorSettings();
      if (host !== LOOPBACK) {
        throw refused({
          code: 'inspect_host_refused',
          message: `inspector.host is ${host}. The inspector binds 127.0.0.1 only.`,
          where: 'inspector.host',
          next: 'Set inspector.host to 127.0.0.1.',
        });
      }
      const processTable = options.processTable ?? createPosixProcessTable();
      const listeners = options.listeners ?? createPosixListenerLookup();
      const factoryVersion = options.factoryVersion ?? packageVersion();
      const { dbPath } = resolveFactoryPaths(process.env);
      let reader: EventLogReadOnly | undefined;
      // The first run of a new home creates the file after inspect has started.
      const openReader = (): void => {
        if (reader === undefined && existsSync(dbPath)) reader = openEventLogReadOnly({ env: process.env });
      };
      openReader();

      const app = express();
      const server = createServer(app);
      app.disable('x-powered-by');
      app.use((req, res, next) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          res.status(405).set('Allow', 'GET, HEAD').end();
          return;
        }
        next();
      });
      app.use((req, res, next) => {
        if (!rejectShotName(req.originalUrl || req.url)) {
          next();
          return;
        }
        res.status(400).type('text/plain').send('Bad request');
      });
      app.use('/api', (_req, _res, next) => {
        try {
          openReader();
        } catch (error) {
          // A writer that is still creating the file reads as schema 0. The next request tries again.
          if (!(error instanceof FactoryError && error.code === 'db_schema_older')) throw error;
        }
        next();
      });
      app.get('/api/runs/:id/events', (req, res) => {
        if (reader === undefined) {
          res.json({ schema_version: 1, events: [] });
          return;
        }
        const id = z.string().min(1).safeParse(req.params.id);
        if (!id.success) {
          res.json({ schema_version: 1, events: [] });
          return;
        }
        const since = z.string().optional().safeParse(req.query.since);
        res.json(readEvents({ reader, runId: id.data, since: since.success ? since.data : 'nope' }));
      });
      app.get('/api/runs/:id/gates', (req, res) => {
        if (reader === undefined) {
          res.json(EMPTY_GATES);
          return;
        }
        const id = z.string().min(1).safeParse(req.params.id);
        if (!id.success) {
          res.json(EMPTY_GATES);
          return;
        }
        res.json(readGateEvidence({ reader, runId: id.data, env: process.env }));
      });
      app.get('/api/runs/:id/explorer', (req, res) => {
        const id = z.string().min(1).safeParse(req.params.id);
        if (reader === undefined || !id.success) {
          res.json({ schema_version: 1, explorer: null });
          return;
        }
        res.json(readExplorer({ reader, env: process.env, runId: id.data }));
      });
      app.get('/api/runs/:id/explorer/video/:attempt', (req, res) => {
        const id = z.string().min(1).safeParse(req.params.id);
        const attempt = parseAttempt(req.params.attempt);
        const found = reader === undefined || !id.success || attempt === undefined
          ? undefined
          : readExplorerVideo({ reader, env: process.env, runId: id.data, attempt });
        if (found === undefined) {
          notFound(res);
          return;
        }
        sendLocal(res, found, 'video/webm');
      });
      app.get('/api/runs/:id/refinement', (req, res) => {
        const id = z.string().min(1).safeParse(req.params.id);
        if (reader === undefined || !id.success) {
          res.json({ schema_version: 1, refinement: null });
          return;
        }
        res.json(readRefinement({ reader, env: process.env, runId: id.data }));
      });
      app.get('/api/runs/:id/refinement/png/:file', (req, res) => {
        const id = z.string().min(1).safeParse(req.params.id);
        const file = z.string().min(1).safeParse(req.params.file);
        const found = reader === undefined || !id.success || !file.success
          ? undefined
          : readRefinementPng({ reader, env: process.env, runId: id.data, file: file.data });
        if (found === undefined) {
          notFound(res);
          return;
        }
        sendLocal(res, found, 'image/png');
      });
      app.get('/api/runs/:id/steps/:step/:attempt', (req, res) => {
        if (reader === undefined) {
          res.json({ schema_version: 1, step: null });
          return;
        }
        const id = z.string().min(1).safeParse(req.params.id);
        const step = z.string().min(1).safeParse(req.params.step);
        const attempt = z.string().min(1).safeParse(req.params.attempt);
        if (!id.success || !step.success || !attempt.success) {
          res.json({ schema_version: 1, step: null });
          return;
        }
        res.json(readStep({
          reader,
          env: process.env,
          runId: id.data,
          step: step.data,
          attempt: attempt.data,
        }));
      });
      app.get('/api/runs/:id/steps/:step/:attempt/conversation', (req, res) => {
        if (reader === undefined) {
          res.json({ schema_version: 1, conversation: null });
          return;
        }
        const id = z.string().min(1).safeParse(req.params.id);
        const step = z.string().min(1).safeParse(req.params.step);
        const attempt = z.string().min(1).safeParse(req.params.attempt);
        if (!id.success || !step.success || !attempt.success) {
          res.json({ schema_version: 1, conversation: null });
          return;
        }
        res.json(readConversation({
          reader,
          env: process.env,
          runId: id.data,
          step: step.data,
          attempt: attempt.data,
        }));
      });
      app.get('/api/runs/:id/steps/:step/:attempt/screenshots', (req, res) => {
        if (reader === undefined) {
          res.json({ schema_version: 1, screenshots: null });
          return;
        }
        const id = z.string().min(1).safeParse(req.params.id);
        const step = z.string().min(1).safeParse(req.params.step);
        const attempt = z.string().min(1).safeParse(req.params.attempt);
        if (!id.success || !step.success || !attempt.success) {
          res.json({ schema_version: 1, screenshots: null });
          return;
        }
        res.json(readScreenshots({
          reader,
          env: process.env,
          runId: id.data,
          step: step.data,
          attempt: attempt.data,
        }));
      });
      app.get('/api/runs/:id/steps/:step/:attempt/screenshots/:file', (req, res) => {
        const file = z.string().min(1).safeParse(req.params.file);
        if (!file.success || !SHOT_FILE.test(file.data)) {
          res.status(400).type('text/plain').send('Bad request');
          return;
        }
        if (reader === undefined) {
          notFound(res);
          return;
        }
        const id = z.string().min(1).safeParse(req.params.id);
        const step = z.string().min(1).safeParse(req.params.step);
        const attempt = z.string().min(1).safeParse(req.params.attempt);
        if (!id.success || !step.success || !attempt.success) {
          notFound(res);
          return;
        }
        const found = readScreenshotFile({
          reader,
          env: process.env,
          runId: id.data,
          step: step.data,
          attempt: attempt.data,
          file: file.data,
        });
        if (found === undefined) {
          notFound(res);
          return;
        }
        sendLocal(res, found, 'image/png');
      });
      app.get('/api/runs/:id/steps/:step/:attempt/mockups/:file', (req, res) => {
        const id = z.string().min(1).safeParse(req.params.id);
        const step = z.string().min(1).safeParse(req.params.step);
        const attempt = parseAttempt(req.params.attempt);
        const file = z.string().min(1).safeParse(req.params.file);
        const found = reader === undefined || !id.success || !step.success || attempt === undefined || !file.success
          ? undefined
          : readMockupPng({ reader, env: process.env, runId: id.data, step: step.data, attempt, file: file.data });
        if (found === undefined) {
          notFound(res);
          return;
        }
        sendLocal(res, found, 'image/png');
      });
      app.get('/api/runs/:id/steps/:step/:attempt/conversation/stream', (req, res) => {
        if (req.method === 'HEAD') {
          res.status(200).set('Content-Type', 'text/event-stream').end();
          return;
        }
        res.status(200).set('Content-Type', 'text/event-stream');
        res.setHeader('Cache-Control', 'no-cache');
        res.flushHeaders();
        const id = z.string().min(1).safeParse(req.params.id);
        const step = z.string().min(1).safeParse(req.params.step);
        const attempt = z.string().min(1).safeParse(req.params.attempt);
        const source = reader;
        if (source === undefined || !id.success || !step.success || !attempt.success) {
          res.write(`event: done\ndata: ${JSON.stringify({ reason: 'empty' })}\n\n`);
          res.end();
          return;
        }
        const state = { sent: 0 };
        let closed = false;
        let timer: ReturnType<Deps['setTimer']> | undefined;
        const stop = (): void => {
          if (closed) return;
          closed = true;
          if (timer !== undefined) deps.clearTimer(timer);
        };
        req.on('close', stop);
        const tick = (): void => {
          if (closed) return;
          const polled = pollConversation(state, {
            reader: source,
            env: process.env,
            runId: id.data,
            step: step.data,
            attempt: attempt.data,
          });
          for (const frame of polled.frames) res.write(frame);
          if (polled.done !== null) {
            res.write(`event: done\ndata: ${JSON.stringify(polled.done)}\n\n`);
            res.end();
            stop();
            return;
          }
          timer = deps.setTimer(tick, CONVERSATION_POLL_MS);
        };
        tick();
      });
      app.get('/api/server', (_req, res) => {
        res.json({ schema_version: 1, server: serverInfo(server, reader, factoryVersion, editor) });
      });
      app.get('/api/list', (_req, res, next) => {
        if (reader === undefined) {
          res.json(EMPTY_LIST);
          return;
        }
        const nowMs = deps.now();
        void readListView({
          reader,
          env: process.env,
          nowMs,
          nowIso: deps.toIso(nowMs),
          processTable,
        }).then((view) => {
          res.json(view);
        }, next);
      });
      app.get('/api/runs/:id', (req, res, next) => {
        if (reader === undefined) {
          res.json({ schema_version: 1, run: null });
          return;
        }
        const id = z.string().min(1).safeParse(req.params.id);
        if (!id.success) {
          res.json({ schema_version: 1, run: null });
          return;
        }
        const nowMs = deps.now();
        void readRun({
          reader,
          processTable,
          runId: id.data,
          env: process.env,
          nowIso: deps.toIso(nowMs),
          nowMs,
        }).then((body) => {
          res.json(body);
        }, next);
      });
      app.use('/api', (_req, res) => {
        notFound(res);
      });
      app.use((req, res, next) => {
        if (unsafePath(req.originalUrl || req.url)) {
          notFound(res);
          return;
        }
        next();
      });
      if (existsSync(uiDir)) {
        const indexHtml = join(uiDir, 'index.html');
        app.use(express.static(uiDir, { index: 'index.html', dotfiles: 'deny', redirect: false, fallthrough: true }));
        // Browser routes are not files. index.html lets /runs, /runs/<id>, /runs/<id>/events, /runs/<id>/gates, /runs/<id>/flow and /runs/<id>/steps/<step>/<attempt> reload.
        if (existsSync(indexHtml)) {
          app.use((_req, res) => {
            res.sendFile(indexHtml);
          });
        }
      }
      app.use((_req, res) => {
        notFound(res);
      });

      server.on('close', () => reader?.close());
      const boundPort = await listen(server, port, listeners);
      openInspectServers.push(server);
      return { message: `http://${LOOPBACK}:${boundPort}`, data: { host: LOOPBACK, port: boundPort } };
    },
  };
}

export const inspectCommand: CommandDef = createInspectCommand();
