import { mkdirSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import type { Server } from 'node:net';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import { createInspectCommand, openInspectServers } from '../../src/cli/inspect.js';
import { createPosixListenerLookup } from '../../src/ports/listener.js';
import type { RunCommand } from '../../src/ports/run-command.js';
import { parseEnvelope, runCapture } from '../support/cli-harness.js';
import { eventLogSandbox, type EventLogSandbox } from '../support/event-log.js';
import { cleanupStatusTest, pointEnvAt } from '../support/status.js';

const holders: Server[] = [];

afterEach(async () => {
  await Promise.all(holders.splice(0).map((server) => new Promise<void>((done) => server.close(() => done()))));
  await Promise.all(openInspectServers.splice(0).map((server) => new Promise<void>((done) => server.close(() => done()))));
  cleanupStatusTest();
});

function useHome(): EventLogSandbox {
  const sb = eventLogSandbox();
  pointEnvAt(sb);
  mkdirSync(sb.home, { recursive: true });
  writeFileSync(join(sb.home, '.factory-dev-home'), 'factory dev home marker\n');
  return sb;
}

function occupy(port: number): Promise<void> {
  const server = net.createServer();
  holders.push(server);
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve());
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

describe('inspect on a busy port', () => {
  test('exits 2 with inspect_port_busy and names the holder pid', async () => {
    const sb = useHome();
    const port = await freePort();
    await occupy(port);
    writeFileSync(join(sb.home, 'config.yaml'), ['version: 1', 'inspector:', '  host: 127.0.0.1', `  port: ${port}`, ''].join('\n'));
    const run: RunCommand = (command) => {
      if (command === 'lsof') {
        return Promise.resolve({
          stdout: `COMMAND   PID USER   FD   TYPE DEVICE SIZE/OFF NODE NAME\nnode    1234 ubuntu   21u  IPv4 1      0t0  TCP 127.0.0.1:${port} (LISTEN)\n`,
          stderr: '',
          exitCode: 0,
        });
      }
      return Promise.resolve({ stdout: 'node factory inspect\n', stderr: '', exitCode: 0 });
    };

    const result = await runCapture(['inspect', '--json'], {
      commands: { inspect: createInspectCommand({ listeners: createPosixListenerLookup({ run }) }) },
    });

    const envelope = parseEnvelope(result);
    expect(result.exitCode).toBe(2);
    expect(envelope.errors[0]?.code).toBe('inspect_port_busy');
    expect(envelope.errors[0]?.message).toContain('is already in use by pid');
  });
});
