import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { createInspectCommand, openInspectServers } from '../../src/cli/inspect.js';
import { openEventLog } from '../../src/event-log/open.js';
import { parseEnvelope, runCapture, type CliRun } from '../support/cli-harness.js';
import { eventLogSandbox, openRaw, runInput, track, type EventLogSandbox } from '../support/event-log.js';
import { createFakeDeps } from '../support/fake-deps.js';
import { cleanupStatusTest, pointEnvAt, snapshotTree } from '../support/status.js';

afterEach(async () => {
  await Promise.all(openInspectServers.splice(0).map((server) => new Promise<void>((done) => server.close(() => done()))));
  cleanupStatusTest();
});

interface Reply {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

function listenInfo(server: Server): AddressInfo {
  const info = server.address();
  if (info === null || typeof info === 'string') throw new Error('server has no address');
  return info;
}

function httpCall(port: number, method: string, path: string): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end();
  });
}

function freePort(): Promise<number> {
  const probe = net.createServer();
  return new Promise((resolve, reject) => {
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const info = probe.address();
      const port = info !== null && typeof info !== 'string' ? info.port : 0;
      probe.close(() => resolve(port));
    });
  });
}

function useHome(): EventLogSandbox {
  const sb = eventLogSandbox();
  pointEnvAt(sb);
  return sb;
}

function writeConfig(sb: EventLogSandbox, host: string, port: number): void {
  mkdirSync(sb.home, { recursive: true });
  writeFileSync(join(sb.home, 'config.yaml'), ['version: 1', 'inspector:', `  host: ${host}`, `  port: ${port}`, ''].join('\n'));
}

/** A db with only a `meta` table holding `schema_version`, as the event-log tests write one. */
function writeSchema(sb: EventLogSandbox, version: string): Buffer {
  mkdirSync(sb.home, { recursive: true });
  const raw = openRaw(sb.dbPath);
  raw.exec('CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
  raw.prepare("INSERT INTO meta (key, value) VALUES ('schema_version', ?)").run(version);
  raw.close();
  return readFileSync(sb.dbPath);
}

function inspect(args: string[] = [], uiDir?: string): Promise<CliRun> {
  const commands = uiDir === undefined ? {} : { commands: { inspect: createInspectCommand({ uiDir }) } };
  return runCapture(['inspect', ...args], commands);
}

describe('inspect socket', () => {
  test('binds 127.0.0.1 on a free port, prints that URL, and GET / returns the UI fixture', async () => {
    const sb = useHome();
    const uiDir = join(sb.tmp, 'ui');
    mkdirSync(uiDir);
    writeFileSync(join(uiDir, 'index.html'), 'inspect-fixture');

    const run = await inspect([], uiDir);

    expect(run.exitCode, run.stderr).toBe(0);
    const server = openInspectServers[0];
    if (!server) throw new Error('inspect did not listen');
    const info = listenInfo(server);
    expect(info.address).toBe('127.0.0.1');
    expect(info.family).toBe('IPv4');
    expect(info.port).not.toBe(0);
    expect(run.stdout).toBe(`http://127.0.0.1:${info.port}\n`);
    const get = await httpCall(info.port, 'GET', '/');
    expect(get.status).toBe(200);
    expect(get.headers['content-type']).toBe('text/html; charset=utf-8');
    expect(get.body).toBe('inspect-fixture');
    expect(get.headers['x-powered-by']).toBeUndefined();
    const head = await httpCall(info.port, 'HEAD', '/');
    expect(head.status).toBe(200);
    expect(head.body).toBe('');
    for (const path of ['/runs', '/runs/run-1']) {
      const reply = await httpCall(info.port, 'GET', path);
      expect(reply.status).toBe(200);
      expect(reply.headers['content-type']).toBe('text/html; charset=utf-8');
      expect(reply.body).toBe('inspect-fixture');
    }
    const list = await httpCall(info.port, 'GET', '/api/list');
    expect(list.headers['content-type']).toBe('application/json; charset=utf-8');
    const gone = await httpCall(info.port, 'GET', '/api/runs');
    expect(gone.status).toBe(404);
    expect(gone.body).toBe('Not found');
  });

  test('a non-loopback inspector.host is refused before listen and the message names that host', async () => {
    const sb = useHome();
    writeConfig(sb, '10.1.2.3', 0);

    const run = await inspect(['--json']);

    const envelope = parseEnvelope(run);
    expect(run.exitCode).toBe(2);
    expect(envelope.errors[0]?.code).toBe('inspect_host_refused');
    expect(envelope.errors[0]?.message).toContain('10.1.2.3');
    expect(envelope.errors[0]?.next).toBeTruthy();
    expect(openInspectServers).toEqual([]);
  });

  test('inspector.editor: cursor is served, and any other editor is config_invalid', async () => {
    const sb = useHome();
    mkdirSync(sb.home, { recursive: true });
    const config = join(sb.home, 'config.yaml');
    writeFileSync(config, 'version: 1\ninspector:\n  editor: cursor\n');
    const run = await inspect();
    expect(run.exitCode, run.stderr).toBe(0);
    const server = openInspectServers[0];
    if (!server) throw new Error('inspect did not listen');
    const body = JSON.parse((await httpCall(listenInfo(server).port, 'GET', '/api/server')).body) as { server: { editor: string } };
    expect(body.server.editor).toBe('cursor');

    writeFileSync(config, 'version: 1\ninspector:\n  editor: vim\n');
    const refused = await inspect(['--json']);
    expect(refused.exitCode).toBe(2);
    expect(parseEnvelope(refused).errors[0]).toMatchObject({ code: 'config_invalid', where: `${config}:3` });
    expect(openInspectServers).toHaveLength(1);
  });

  test('a second inspect on a taken port exits without writing, and the db and run folder match the bytes from before either start', async () => {
    const sb = useHome();
    const dbBefore = writeSchema(sb, '5');
    const planPath = join(sb.home, 'runs', 'demo', 'FE-101', 'plan.md');
    mkdirSync(join(sb.home, 'runs', 'demo', 'FE-101'), { recursive: true });
    writeFileSync(planPath, 'plan-bytes');
    const planBefore = readFileSync(planPath);

    let port = await freePort();
    writeConfig(sb, '127.0.0.1', port);
    let tree = snapshotTree(sb.home);
    let first = await inspect(['--json']);
    if (first.exitCode !== 0 && parseEnvelope(first).errors[0]?.code === 'inspect_port_busy') {
      port = await freePort();
      writeConfig(sb, '127.0.0.1', port);
      tree = snapshotTree(sb.home);
      first = await inspect(['--json']);
    }

    expect(first.exitCode, first.stderr).toBe(0);
    const server = openInspectServers[0];
    if (!server) throw new Error('inspect did not listen');
    const info = listenInfo(server);
    expect(info.port).toBe(port);
    const second = await inspect(['--json']);

    const envelope = parseEnvelope(second);
    expect(second.exitCode).toBe(2);
    expect(envelope.errors[0]?.code).toBe('inspect_port_busy');
    expect(envelope.errors[0]?.message).toContain(String(info.port));
    expect(readFileSync(sb.dbPath).equals(dbBefore)).toBe(true);
    expect(readFileSync(planPath).equals(planBefore)).toBe(true);
    expect(snapshotTree(sb.home)).toEqual(tree);
  });

  test('--json envelope carries the bound host and port, and GET /api/list still answers', async () => {
    useHome();
    const run = await inspect(['--json']);

    const envelope = parseEnvelope(run);
    const server = openInspectServers[0];
    if (!server) throw new Error('inspect did not listen');
    const info = listenInfo(server);
    expect(envelope.schema_version).toBe(1);
    expect(envelope.command).toBe('inspect');
    expect(envelope.ok).toBe(true);
    expect(envelope.exit_code).toBe(0);
    expect(envelope.next_command).toBeNull();
    expect(envelope.errors).toEqual([]);
    expect(envelope.data).toEqual({ host: '127.0.0.1', port: info.port });
    expect(envelope.message).toBe(`http://127.0.0.1:${info.port}`);
    expect(run.stderr).toBe('');
    const list = await httpCall(info.port, 'GET', '/api/list');
    expect(list.status).toBe(200);
    expect(JSON.parse(list.body)).toEqual({
      schema_version: 1,
      runs: [],
      active: { count: 0 },
      week: { count: 0, cost: '\u2013' },
    });
  });

  test('a second inspect with port 0 binds another free port and creates no factory.db', async () => {
    const sb = useHome();

    const first = await inspect([]);
    const second = await inspect([]);

    expect(first.exitCode, first.stderr).toBe(0);
    expect(second.exitCode, second.stderr).toBe(0);
    const ports = openInspectServers.map((server) => listenInfo(server));
    expect(ports.map((info) => info.address)).toEqual(['127.0.0.1', '127.0.0.1']);
    expect(ports[0]?.port).not.toBe(0);
    expect(ports[1]?.port).not.toBe(0);
    expect(ports[0]?.port).not.toBe(ports[1]?.port);
    expect(existsSync(sb.dbPath)).toBe(false);
  });

  test('inspect skips the git check', async () => {
    useHome();
    const runGitVersion = vi.fn(async (): Promise<string> => {
      throw new Error('git must not be started');
    });

    const run = await runCapture(['inspect'], { runGitVersion });

    expect(run.exitCode, run.stderr).toBe(0);
    expect(runGitVersion).not.toHaveBeenCalled();
  });

  test('help lists inspect', async () => {
    const run = await runCapture(['help']);

    expect(run.exitCode, run.stderr).toBe(0);
    const lines = run.stdout.split('\n').filter((line) => line.includes('inspect') && line.includes('Serve a read-only page on 127.0.0.1.'));
    expect(lines).toHaveLength(1);
  });
});

describe('inspect routes', () => {
  test('POST, PUT and DELETE to / each return 405 and the database bytes stay the same', async () => {
    const sb = useHome();
    writeSchema(sb, '5');
    const run = await inspect([]);
    expect(run.exitCode, run.stderr).toBe(0);
    const server = openInspectServers[0];
    if (!server) throw new Error('inspect did not listen');
    const info = listenInfo(server);
    const before = readFileSync(sb.dbPath);

    for (const method of ['POST', 'PUT', 'DELETE']) {
      const reply = await httpCall(info.port, method, '/');
      expect(reply.status).toBe(405);
      expect(reply.body).toBe('');
      expect(reply.headers.allow).toBe('GET, HEAD');
    }
    expect(readFileSync(sb.dbPath).equals(before)).toBe(true);
  });

  test('GET /api/server carries the server block, the list omits it, and a missing database is not created', async () => {
    const sb = useHome();
    const deps = createFakeDeps({ start: Date.parse('2026-03-09T00:00:00.000Z') });
    const log = track(openEventLog({ env: sb.env, deps }));
    log.insertRun(runInput({
      run_id: 'run-1',
      ticket: 'FE-1',
      status: 'passed',
      started_at: '2026-03-09T00:00:00.000Z',
    }));
    log.close();

    const opened = await runCapture(['inspect'], {
      commands: { inspect: createInspectCommand({ factoryVersion: '0.1.0', deps }) },
    });
    expect(opened.exitCode, opened.stderr).toBe(0);
    const listening = openInspectServers[0];
    if (!listening) throw new Error('inspect did not listen');
    const bound = listenInfo(listening);
    const withDb = JSON.parse((await httpCall(bound.port, 'GET', '/api/list')).body) as {
      schema_version: number;
      runs: unknown[];
      server?: unknown;
    };
    expect(withDb.schema_version).toBe(1);
    expect(withDb.server).toBeUndefined();
    expect(withDb.runs.length).toBeGreaterThan(0);
    expect(JSON.parse((await httpCall(bound.port, 'GET', '/api/server')).body)).toEqual({
      schema_version: 1,
      server: {
        host: '127.0.0.1',
        port: bound.port,
        factory_version: '0.1.0',
        db_schema_version: 5,
        poll_interval_ms: 1000,
        editor: 'vscode',
      },
    });

    await new Promise<void>((done) => listening.close(() => done()));
    openInspectServers.splice(0);

    const empty = eventLogSandbox();
    pointEnvAt(empty);
    expect(existsSync(empty.dbPath)).toBe(false);
    const missing = await runCapture(['inspect'], {
      commands: { inspect: createInspectCommand({ factoryVersion: '0.1.0', deps }) },
    });
    expect(missing.exitCode, missing.stderr).toBe(0);
    expect(existsSync(empty.dbPath)).toBe(false);
    const second = openInspectServers[0];
    if (!second) throw new Error('inspect did not listen');
    const free = listenInfo(second);
    const body = JSON.parse((await httpCall(free.port, 'GET', '/api/list')).body) as unknown;
    expect(existsSync(empty.dbPath)).toBe(false);
    expect(body).toEqual({
      schema_version: 1,
      runs: [],
      active: { count: 0 },
      week: { count: 0, cost: '\u2013' },
    });
    expect(JSON.parse((await httpCall(free.port, 'GET', '/api/server')).body)).toEqual({
      schema_version: 1,
      server: {
        host: '127.0.0.1',
        port: free.port,
        factory_version: '0.1.0',
        db_schema_version: null,
        poll_interval_ms: 1000,
        editor: 'vscode',
      },
    });
    expect(existsSync(empty.dbPath)).toBe(false);
  });

  test('a missing factory.db starts the server, creates no file, and the JSON routes answer empty', async () => {
    const sb = useHome();
    const uiDir = join(sb.tmp, 'missing-ui');
    expect(existsSync(sb.dbPath)).toBe(false);
    expect(existsSync(sb.home)).toBe(false);

    const run = await inspect([], uiDir);

    expect(run.exitCode, run.stderr).toBe(0);
    expect(existsSync(sb.dbPath)).toBe(false);
    expect(existsSync(sb.home)).toBe(false);
    const server = openInspectServers[0];
    if (!server) throw new Error('inspect did not listen');
    const info = listenInfo(server);
    const list = await httpCall(info.port, 'GET', '/api/list');
    expect(list.status).toBe(200);
    expect(list.headers['content-type']).toBe('application/json; charset=utf-8');
    expect(JSON.parse(list.body)).toEqual({
      schema_version: 1,
      runs: [],
      active: { count: 0 },
      week: { count: 0, cost: '\u2013' },
    });
    expect((await httpCall(info.port, 'GET', '/api/runs/run-1')).body).toBe('{"schema_version":1,"run":null}');
    expect((await httpCall(info.port, 'GET', '/api/runs/run-1/events')).body).toBe('{"schema_version":1,"events":[]}');
    const root = await httpCall(info.port, 'GET', '/');
    expect(root.status).toBe(404);
    expect(root.body).toBe('Not found');
  });

  test('a run recorded after inspect started without factory.db is listed, without a restart', async () => {
    const sb = useHome();
    const run = await inspect([]);
    expect(run.exitCode, run.stderr).toBe(0);
    const server = openInspectServers[0];
    if (!server) throw new Error('inspect did not listen');
    const { port } = listenInfo(server);
    const runIds = async (): Promise<string[]> => {
      const reply = await httpCall(port, 'GET', '/api/list');
      expect(reply.status, reply.body).toBe(200);
      return (JSON.parse(reply.body) as { runs: { run_id: string }[] }).runs.map((row) => row.run_id);
    };
    expect(await runIds()).toEqual([]);

    // The file exists but the writer has not migrated it yet.
    mkdirSync(sb.home, { recursive: true });
    writeFileSync(sb.dbPath, '');
    expect(await runIds()).toEqual([]);

    const log = track(openEventLog({ env: sb.env, deps: createFakeDeps() }));
    log.insertRun(runInput({ run_id: 'run-1', ticket: 'FE-1' }));
    log.close();

    expect(await runIds()).toEqual(['run-1']);
  });

  test('schema version 0 exits db_schema_older and stays 0', async () => {
    const sb = useHome();
    const before = writeSchema(sb, '0');

    const run = await inspect(['--json']);

    const envelope = parseEnvelope(run);
    expect(run.exitCode).toBe(4);
    expect(envelope.errors[0]?.code).toBe('db_schema_older');
    expect(envelope.errors[0]?.where).toBe(sb.dbPath);
    expect(readFileSync(sb.dbPath).equals(before)).toBe(true);
    const raw = openRaw(sb.dbPath, { readOnly: true });
    expect(raw.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get()?.value).toBe('0');
    raw.close();
    expect(openInspectServers).toEqual([]);
  });

  test('schema version 6 exits db_schema_newer and the file bytes stay the same', async () => {
    const sb = useHome();
    const before = writeSchema(sb, '6');

    const run = await inspect(['--json']);

    const envelope = parseEnvelope(run);
    expect(run.exitCode).toBe(4);
    expect(envelope.errors[0]?.code).toBe('db_schema_newer');
    expect(envelope.errors[0]?.where).toBe(sb.dbPath);
    expect(readFileSync(sb.dbPath).equals(before)).toBe(true);
    expect(openInspectServers).toEqual([]);
  });

  test('GET outside the UI directory is 404 and does not return the outside bytes', async () => {
    const sb = useHome();
    const uiDir = join(sb.tmp, 'ui');
    mkdirSync(uiDir);
    writeFileSync(join(sb.tmp, 'outside.txt'), 'secret-outside');

    const run = await inspect([], uiDir);

    expect(run.exitCode, run.stderr).toBe(0);
    const server = openInspectServers[0];
    if (!server) throw new Error('inspect did not listen');
    const info = listenInfo(server);
    for (const path of ['/../outside.txt', '/..%2Foutside.txt']) {
      const reply = await httpCall(info.port, 'GET', path);
      expect(reply.status).toBe(404);
      expect(reply.body).toBe('Not found');
      expect(reply.body).not.toBe('secret-outside');
    }
  });

  test('OPTIONS to / is 405', async () => {
    useHome();
    const run = await inspect([]);
    expect(run.exitCode, run.stderr).toBe(0);
    const server = openInspectServers[0];
    if (!server) throw new Error('inspect did not listen');
    const reply = await httpCall(listenInfo(server).port, 'OPTIONS', '/');
    expect(reply.status).toBe(405);
    expect(reply.body).toBe('');
    expect(reply.headers.allow).toBe('GET, HEAD');
    expect(reply.headers['x-powered-by']).toBeUndefined();
  });
});
