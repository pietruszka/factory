import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

import { z } from 'zod';

import type { Deps } from '../platform/deps.js';
import { FactoryError } from '../platform/errors.js';
import type { JsonRecord, JsonValue } from '../platform/json.js';

const PROTOCOL = '2025-06-18';
const CALL_TIMEOUT_MS = 120_000;

export interface FigcraftClient {
  /** Calls one MCP tool and returns the JSON of its text result. A tool error throws `figcraft_failed`. */
  callTool(name: string, args: JsonRecord): Promise<JsonValue>;
  /** Ends the server. Safe to call twice. */
  close(): void;
}

interface FigcraftOptions {
  /** The `figcraft-cli` binary. */
  command: string;
  /** The only folder the server may read and write. It must exist. */
  root: string;
  env: NodeJS.ProcessEnv;
  deps: Deps;
}

/** A JSON-RPC response. `result` is read as a tool result; `initialize` has neither key of one. */
const replySchema = z.object({
  id: z.number(),
  result: z
    .object({ content: z.array(z.object({ text: z.string().optional() })).default([]), isError: z.boolean().default(false) })
    .optional(),
  error: z.object({ message: z.string() }).optional(),
});
type ToolResult = NonNullable<z.infer<typeof replySchema>['result']>;

/** The text as JSON, or `undefined` when it is not. */
function parseJson(text: string): JsonValue | undefined {
  try {
    // SAFETY: JSON.parse returns only JSON values.
    return JSON.parse(text) as JsonValue;
  } catch {
    return undefined;
  }
}

const failed = (code: 'figcraft_failed' | 'figcraft_unavailable', message: string) =>
  new FactoryError({
    code,
    message,
    where: 'figcraft',
    next: 'Set figcraft.command in the factory config to a working figcraft-cli, then try again.',
    exitCode: 1,
  });

/**
 * `figcraft-cli mcp` over stdio. `--headless` keeps every call out of an open FigCraft window, both roots confine file access to `root`,
 * and without `--automation-allow-server` the server reaches no network. The child ends when its stdin closes.
 */
export async function connectFigcraft({ command, root, env, deps }: FigcraftOptions): Promise<FigcraftClient> {
  // Only what a local binary needs, so no control token or collab setting of the parent reaches it.
  const childEnv = Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'LANG'].flatMap((key) => (env[key] === undefined ? [] : [[key, env[key]]])));
  const child = spawn(command, ['mcp', '--headless', '--automation-read-root', root, '--automation-write-root', root], {
    cwd: root,
    env: childEnv,
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const waiting = new Map<number, { resolve: (value: ToolResult) => void; reject: (error: FactoryError) => void }>();
  let dead: FactoryError | undefined;
  const die = (error: FactoryError) => {
    dead ??= error;
    for (const call of waiting.values()) call.reject(dead);
    waiting.clear();
  };
  child.once('error', (error) => die(failed('figcraft_unavailable', `Could not start ${command}: ${error.message}.`)));
  child.once('close', (code) => die(failed('figcraft_failed', `figcraft-cli stopped with exit code ${code ?? 'none'}.`)));
  // A write to a child that already exited is reported by `close`.
  child.stdin.on('error', () => undefined);
  createInterface({ input: child.stdout }).on('line', (line) => {
    const reply = replySchema.safeParse(parseJson(line)).data;
    if (reply === undefined) return;
    const call = waiting.get(reply.id);
    waiting.delete(reply.id);
    if (reply.result !== undefined) call?.resolve(reply.result);
    else call?.reject(failed('figcraft_failed', `figcraft-cli refused a request: ${reply.error?.message ?? 'no message'}`));
  });

  const send = (message: JsonRecord) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  let nextId = 0;
  const request = async (method: string, params: JsonRecord): Promise<ToolResult> => {
    if (dead !== undefined) throw dead;
    const id = (nextId += 1);
    let timer: ReturnType<Deps['setTimer']> | undefined;
    try {
      return await new Promise<ToolResult>((resolve, reject) => {
        waiting.set(id, { resolve, reject });
        timer = deps.setTimer(() => reject(failed('figcraft_failed', `figcraft-cli did not answer ${method} in time.`)), CALL_TIMEOUT_MS);
        send({ id, method, params });
      });
    } finally {
      if (timer !== undefined) deps.clearTimer(timer);
    }
  };
  const close = () => {
    child.stdin.end();
    child.kill();
  };

  try {
    await request('initialize', { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'factory', version: '1' } });
  } catch (error) {
    close();
    throw error;
  }
  send({ method: 'notifications/initialized' });

  return {
    async callTool(name, args) {
      const result = await request('tools/call', { name, arguments: args });
      const text = result.content.find((block) => block.text !== undefined)?.text;
      if (result.isError) throw failed('figcraft_failed', `FigCraft ${name} failed: ${text ?? 'no message'}`);
      return text === undefined ? null : (parseJson(text) ?? text);
    },
    close,
  };
}
