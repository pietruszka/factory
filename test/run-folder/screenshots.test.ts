import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';

import { createCursorAgentRuntime } from '../../src/adapters/cursor-agent.js';
import { createOpenCodeRuntime } from '../../src/adapters/opencode.js';
import { createFakeProcessTable } from '../../src/ports/process-table.js';
import { createFakeSpawner, type OpenFakeSpawner, type SpawnRequest } from '../../src/ports/spawner.js';
import { runSteps } from '../../src/run-state/step-runner.js';
import type { StepResult, WorkerRuntime } from '../../src/worker-runtime/types.js';
import { createWorktree } from '../../src/worktree/create.js';
import { childRecorded, cleanupRunStateTest, instrument, runStateFixture, stepSpec, type RunStateFixture } from '../support/run-state.js';
import { listTree } from '../support/work-repo.js';
import { scopeConfig } from '../support/write-scope.js';

afterEach(cleanupRunStateTest);

const AT = '2026-01-01T10:00:00.000Z';
const PNG_A = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const PNG_B = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const RESULT =
  '{"type":"result","subtype":"success","is_error":false,"result":"PROBE_OK","session_id":"ses_1","usage":{"inputTokens":3,"outputTokens":1}}';
const STEP_FINISH = '{"type":"step_finish","part":{"tokens":{"input":1,"output":1},"cost":0}}';

const png = (data: string): Buffer => Buffer.from(data, 'base64');

function wrapped(data: string): { image: { data: string; mimeType: string } } {
  return { image: { data, mimeType: 'image/png' } };
}

function block(data: string): { type: string; data: string; mimeType: string } {
  return { type: 'image', data, mimeType: 'image/png' };
}

function mcpLine(content: readonly unknown[]): string {
  return JSON.stringify({
    type: 'tool_call',
    subtype: 'completed',
    call_id: 'c1',
    tool_call: {
      mcpToolCall: {
        args: { toolName: 'browser_take_screenshot', providerIdentifier: 'playwright' },
        result: { success: { content } },
      },
    },
  });
}

function strippedLine(): string {
  return JSON.stringify({
    type: 'tool_call',
    subtype: 'completed',
    call_id: 'c1',
    tool_call: {
      mcpToolCall: {
        args: { toolName: 'chrome-devtools__take_screenshot' },
        result: {
          success: {
            content: [
              {
                type: 'text',
                text: "Took a screenshot of the current page's viewport.\n[image content will be provided separately]",
              },
            ],
          },
        },
      },
    },
  });
}

function writeInbox(request: SpawnRequest, name: string, bytes: Buffer): string {
  const dir = request.env?.FACTORY_SCREENSHOTS_DIR;
  if (dir === undefined) throw new Error('inbox missing');
  writeFileSync(join(dir, name), bytes);
  return dir;
}

function shotDir(state: RunStateFixture, stem: string): string {
  return join(state.runFolder, 'runs', 'run-1', 'evidence', 'screenshots', stem);
}

function mode(path: string): number {
  return statSync(path).mode & 0o777;
}

interface Started {
  state: RunStateFixture;
  pending: ReturnType<typeof runSteps>;
  results: StepResult[];
}

function startBuild(state: RunStateFixture, runtime: WorkerRuntime, timeoutMs?: number): Started {
  const recorded = instrument(runtime);
  const spec = stepSpec('build', { prompt: 'Do the build step.' });
  if (timeoutMs !== undefined) spec.timeoutMs = timeoutMs;
  const pending = runSteps({
    run: state.run,
    runtime: recorded.runtime,
    phase: 'building',
    cwd: state.worktree,
    steps: [spec],
  });
  return { state, pending, results: recorded.results };
}

function cursorRuntime(state: RunStateFixture, spawner: OpenFakeSpawner): WorkerRuntime {
  return createCursorAgentRuntime({
    spawner,
    processTable: createFakeProcessTable(),
    deps: state.context.deps,
    eventLog: state.context.log,
  });
}

function prepared(): RunStateFixture {
  const state = runStateFixture();
  mkdirSync(state.worktree, { recursive: true });
  state.arrange('building');
  return state;
}

async function openChild(state: RunStateFixture, spawner: OpenFakeSpawner) {
  await childRecorded(state);
  const child = spawner.openChildren[0];
  if (child === undefined) throw new Error('open child missing');
  return child;
}

describe('build step screenshots', () => {
  test('a build step saves each distinct png once', async () => {
    const state = prepared();
    const stdout = [mcpLine([wrapped(PNG_A)]), mcpLine([wrapped(PNG_B)]), mcpLine([wrapped(PNG_A)]), RESULT].join('\n') + '\n';
    const spawner = createFakeSpawner({ reply: () => ({ stdout }) });
    const started = startBuild(state, cursorRuntime(state, spawner));

    await started.pending;

    const dir = shotDir(state, 'build');
    expect(readdirSync(dir).sort()).toEqual(['01.png', '02.png', 'index.ndjson']);
    expect(readFileSync(join(dir, '01.png'))).toEqual(png(PNG_A));
    expect(readFileSync(join(dir, '02.png'))).toEqual(png(PNG_B));
    expect(mode(dir)).toBe(0o700);
    for (const name of ['01.png', '02.png', 'index.ndjson']) expect(mode(join(dir, name))).toBe(0o600);
    const index = readFileSync(join(dir, 'index.ndjson'), 'utf8').trim().split('\n').map((line) => JSON.parse(line) as unknown);
    expect(index).toEqual([
      { n: '01', file: '01.png', bytes: 68, at: AT },
      { n: '02', file: '02.png', bytes: 70, at: AT },
    ]);
    expect(readFileSync(join(state.runFolder, 'runs', 'run-1', 'conversations', 'build.ndjson'), 'utf8')).toContain('PROBE_OK');
    expect(state.status()).toBe('building');
    expect(started.results[0]?.exitReason).toBe('ok');
  });

  test('attempt 2 saves build-2/01.png and leaves build/01.png', async () => {
    const state = prepared();
    let n = 0;
    const spawner = createFakeSpawner({
      reply: () => {
        n += 1;
        const data = n === 1 ? PNG_A : PNG_B;
        return { stdout: `${mcpLine([wrapped(data)])}\n${RESULT}\n` };
      },
    });
    const runtime = cursorRuntime(state, spawner);
    await startBuild(state, runtime).pending;
    const first = readFileSync(join(shotDir(state, 'build'), '01.png'));

    await runSteps({
      run: state.run,
      runtime,
      phase: 'building',
      cwd: state.worktree,
      rerun: ['build'],
      steps: [stepSpec('build', { prompt: 'Do the build step.' })],
    });

    expect(readFileSync(join(shotDir(state, 'build'), '01.png'))).toEqual(first);
    expect(first).toEqual(png(PNG_A));
    expect(readFileSync(join(shotDir(state, 'build-2'), '01.png'))).toEqual(png(PNG_B));
    expect(readdirSync(shotDir(state, 'build')).sort()).toEqual(['01.png', 'index.ndjson']);
  });

  test('timeout keeps the two pngs already written', async () => {
    const state = prepared();
    const spawner = createFakeSpawner({ open: true });
    const started = startBuild(state, cursorRuntime(state, spawner), 1000);
    const child = await openChild(state, spawner);

    child.push('stdout', `${mcpLine([wrapped(PNG_A)])}\n`);
    child.push('stdout', `${mcpLine([wrapped(PNG_B)])}\n`);
    state.fx.deps.advance(1000);
    child.finish({ code: null, signal: 'SIGKILL' });
    await started.pending;

    const dir = shotDir(state, 'build');
    expect(readFileSync(join(dir, '01.png'))).toEqual(png(PNG_A));
    expect(readFileSync(join(dir, '02.png'))).toEqual(png(PNG_B));
    expect(mode(join(dir, '01.png'))).toBe(0o600);
    expect(mode(join(dir, '02.png'))).toBe(0o600);
    expect(started.results[0]?.exitReason).toBe('timeout');
  });

  test('a non-zero exit keeps the two pngs already written', async () => {
    const state = prepared();
    const spawner = createFakeSpawner({
      reply: () => ({
        code: 1,
        chunks: [
          { stream: 'stdout', text: `${mcpLine([wrapped(PNG_A)])}\n` },
          { stream: 'stdout', text: `${mcpLine([wrapped(PNG_B)])}\n` },
        ],
      }),
    });
    const started = startBuild(state, cursorRuntime(state, spawner));

    await started.pending;

    const dir = shotDir(state, 'build');
    expect(readFileSync(join(dir, '01.png'))).toEqual(png(PNG_A));
    expect(readFileSync(join(dir, '02.png'))).toEqual(png(PNG_B));
    expect(started.results[0]?.exitReason).toBe('exit_nonzero');
  });

  test('kill keeps the two pngs already written', async () => {
    const state = prepared();
    const spawner = createFakeSpawner({ open: true });
    const inner = cursorRuntime(state, spawner);
    const recorded = instrument(inner);
    let kill: (() => Promise<void>) | undefined;
    const runtime: WorkerRuntime = {
      id: recorded.runtime.id,
      capabilities: () => recorded.runtime.capabilities(),
      detectVersion: () => recorded.runtime.detectVersion(),
      start(request) {
        const step = recorded.runtime.start(request);
        kill = () => step.kill();
        return step;
      },
    };
    const pending = runSteps({
      run: state.run,
      runtime,
      phase: 'building',
      cwd: state.worktree,
      steps: [stepSpec('build', { prompt: 'Do the build step.' })],
    });
    const child = await openChild(state, spawner);
    child.push('stdout', `${mcpLine([wrapped(PNG_A)])}\n`);
    child.push('stdout', `${mcpLine([wrapped(PNG_B)])}\n`);
    if (kill === undefined) throw new Error('kill missing');
    await kill();
    child.finish({ code: null, signal: 'SIGKILL' });
    await pending;

    const dir = shotDir(state, 'build');
    expect(readFileSync(join(dir, '01.png'))).toEqual(png(PNG_A));
    expect(readFileSync(join(dir, '02.png'))).toEqual(png(PNG_B));
    expect(recorded.results[0]?.exitReason).toBe('killed');
  });

  test('a build step with no png writes no screenshot file', async () => {
    const state = prepared();
    const stdout = `{"type":"assistant","text":"hello"}\n${RESULT}\n`;
    const spawner = createFakeSpawner({ reply: () => ({ stdout }) });
    const started = startBuild(state, cursorRuntime(state, spawner));

    await started.pending;

    expect(existsSync(join(state.runFolder, 'runs', 'run-1', 'evidence', 'screenshots'))).toBe(false);
    expect(existsSync(join(state.runFolder, 'runs', 'run-1', 'conversations', 'build.ndjson'))).toBe(true);
    expect(state.status()).toBe('building');
    expect(started.results[0]?.exitReason).toBe('ok');
  });

  test('a jpeg block and a read tool write no screenshot file', async () => {
    const state = prepared();
    const jpeg = mcpLine([{ image: { data: 'aaaa', mimeType: 'image/jpeg' } }]);
    const read = JSON.stringify({
      type: 'tool_call',
      subtype: 'completed',
      call_id: 'c2',
      tool_call: { readToolCall: { result: { success: { content: PNG_A } } } },
    });
    const spawner = createFakeSpawner({ reply: () => ({ stdout: `${jpeg}\n${read}\n${RESULT}\n` }) });
    const started = startBuild(state, cursorRuntime(state, spawner));

    await started.pending;

    expect(existsSync(join(state.runFolder, 'runs', 'run-1', 'evidence', 'screenshots'))).toBe(false);
    expect(state.status()).toBe('building');
  });

  test('two pngs are complete before the child exits', async () => {
    const state = prepared();
    const spawner = createFakeSpawner({ open: true });
    const started = startBuild(state, cursorRuntime(state, spawner));
    const child = await openChild(state, spawner);
    const second = `${mcpLine([wrapped(PNG_B)])}\n`;
    const splitAt = second.indexOf(PNG_B) + 8;

    child.push('stdout', `${mcpLine([wrapped(PNG_A)])}\n`);
    child.push('stdout', second.slice(0, splitAt));
    const dir = shotDir(state, 'build');
    expect(readdirSync(dir).sort()).toEqual(['01.png', 'index.ndjson']);
    child.push('stdout', second.slice(splitAt));

    expect(readFileSync(join(dir, '01.png'))).toEqual(png(PNG_A));
    expect(readFileSync(join(dir, '02.png'))).toEqual(png(PNG_B));
    expect(mode(join(dir, '01.png'))).toBe(0o600);
    expect(mode(join(dir, '02.png'))).toBe(0o600);
    expect(readFileSync(join(dir, '01.png')).subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect(readFileSync(join(dir, '02.png')).subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect(readdirSync(dir).some((name) => name.endsWith('.tmp'))).toBe(false);
    child.push('stdout', `${RESULT}\n`);
    child.finish({ code: 0 });
    await started.pending;

    expect(started.results[0]?.exitReason).toBe('ok');
  });

  test('two png blocks in one tool result write 01.png and 02.png', async () => {
    const state = prepared();
    const stdout = `${mcpLine([wrapped(PNG_A), block(PNG_B)])}\n${RESULT}\n`;
    const spawner = createFakeSpawner({ reply: () => ({ stdout }) });
    await startBuild(state, cursorRuntime(state, spawner)).pending;

    const dir = shotDir(state, 'build');
    expect(readFileSync(join(dir, '01.png'))).toEqual(png(PNG_A));
    expect(readFileSync(join(dir, '02.png'))).toEqual(png(PNG_B));
  });

  test('an opencode browser tool saves the png attachment', async () => {
    const state = prepared();
    const tool = JSON.stringify({
      type: 'tool_use',
      part: {
        tool: 'browser_take_screenshot',
        state: {
          status: 'completed',
          attachments: [{ type: 'file', mime: 'image/png', url: `data:image/png;base64,${PNG_A}` }],
        },
      },
    });
    const spawner = createFakeSpawner({ reply: () => ({ stdout: `${tool}\n${STEP_FINISH}\n` }) });
    const runtime = createOpenCodeRuntime({
      spawner,
      processTable: createFakeProcessTable(),
      deps: state.context.deps,
      eventLog: state.context.log,
    });
    await startBuild(state, runtime).pending;

    expect(readFileSync(join(shotDir(state, 'build'), '01.png'))).toEqual(png(PNG_A));
  });

  test('a stripped tool result saves the png from the temp inbox', async () => {
    const state = prepared();
    const spawner = createFakeSpawner({
      reply: (request) => {
        writeInbox(request, 'view.png', png(PNG_A));
        return { stdout: `${strippedLine()}\n${RESULT}\n` };
      },
    });
    const started = startBuild(state, cursorRuntime(state, spawner));

    await started.pending;

    const dir = shotDir(state, 'build');
    const inbox = spawner.requests[0]?.env?.FACTORY_SCREENSHOTS_DIR;
    if (inbox === undefined) throw new Error('inbox missing');
    expect(readFileSync(join(dir, '01.png'))).toEqual(png(PNG_A));
    expect(mode(join(dir, '01.png'))).toBe(0o600);
    const index = readFileSync(join(dir, 'index.ndjson'), 'utf8').trim().split('\n').map((line) => JSON.parse(line) as unknown);
    expect(index).toEqual([{ n: '01', file: '01.png', bytes: png(PNG_A).length, at: AT }]);
    expect(existsSync(inbox)).toBe(false);
    expect(readFileSync(join(state.runFolder, 'runs', 'run-1', 'prompts', 'build.md'), 'utf8')).toContain(inbox);
    expect(started.results[0]?.exitReason).toBe('ok');
  });

  test('the same png bytes from the inbox and an inline block are stored once', async () => {
    const state = prepared();
    const spawner = createFakeSpawner({
      reply: (request) => {
        writeInbox(request, 'view.png', png(PNG_A));
        return { stdout: `${mcpLine([wrapped(PNG_A)])}\n${RESULT}\n` };
      },
    });

    await startBuild(state, cursorRuntime(state, spawner)).pending;

    expect(readdirSync(shotDir(state, 'build')).sort()).toEqual(['01.png', 'index.ndjson']);
    expect(readFileSync(join(shotDir(state, 'build'), '01.png'))).toEqual(png(PNG_A));
  });

  test('an inbox png does not breach write scope', async () => {
    const state = runStateFixture();
    createWorktree(state.fx.options());
    state.arrange('building');
    const scratch = join(state.fx.sb.tmp, 'scratch');
    mkdirSync(scratch, { recursive: true });
    const spawner = createFakeSpawner({
      reply: (request) => {
        writeInbox(request, 'view.png', png(PNG_A));
        return { stdout: `${strippedLine()}\n${RESULT}\n` };
      },
    });
    const recorded = instrument(cursorRuntime(state, spawner));

    await runSteps({
      run: state.run,
      runtime: recorded.runtime,
      phase: 'building',
      cwd: state.worktree,
      steps: [stepSpec('build', { prompt: 'Do the build step.', role: 'builder' })],
      writeScope: { config: scopeConfig(), tempDir: scratch },
    });

    expect(recorded.results[0]?.exitReason).toBe('ok');
    expect(readFileSync(join(shotDir(state, 'build'), '01.png'))).toEqual(png(PNG_A));
    expect(state.rows("SELECT status, payload_json FROM events WHERE run_id = 'run-1' AND type = 'write_scope'")).toEqual([
      { status: 'ok', payload_json: '{"changes":[],"restored":[]}' },
    ]);
    expect(listTree(state.worktree, true).filter((name) => name.endsWith('.png'))).toEqual([]);
  });

  test('an inbox png stays until close and is stored once per step', async () => {
    const state = prepared();
    const spawner = createFakeSpawner({ open: true });
    const started = startBuild(state, cursorRuntime(state, spawner));
    const child = await openChild(state, spawner);
    const request = spawner.requests[0];
    if (request === undefined) throw new Error('request missing');
    const inbox = writeInbox(request, 'view.png', png(PNG_A));
    const dir = shotDir(state, 'build');
    const index = (): unknown[] =>
      readFileSync(join(dir, 'index.ndjson'), 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as unknown);

    child.push('stdout', `${strippedLine()}\n`);
    expect(readFileSync(join(dir, '01.png'))).toEqual(png(PNG_A));
    expect(index()).toEqual([{ n: '01', file: '01.png', bytes: png(PNG_A).length, at: AT }]);
    expect(readFileSync(join(inbox, 'view.png'))).toEqual(png(PNG_A));

    child.push('stdout', `${strippedLine()}\n`);
    expect(readdirSync(dir).sort()).toEqual(['01.png', 'index.ndjson']);
    expect(readFileSync(join(inbox, 'view.png'))).toEqual(png(PNG_A));

    writeInbox(request, 'again.png', png(PNG_A));
    child.push('stdout', `${strippedLine()}\n`);
    expect(readdirSync(dir).sort()).toEqual(['01.png', 'index.ndjson']);

    child.push('stdout', `${mcpLine([wrapped(PNG_A)])}\n`);
    expect(readdirSync(dir).sort()).toEqual(['01.png', 'index.ndjson']);

    writeInbox(request, 'view.png', png(PNG_B));
    child.push('stdout', `${strippedLine()}\n`);
    expect(readFileSync(join(dir, '01.png'))).toEqual(png(PNG_A));
    expect(readFileSync(join(dir, '02.png'))).toEqual(png(PNG_B));
    expect(index()).toEqual([
      { n: '01', file: '01.png', bytes: png(PNG_A).length, at: AT },
      { n: '02', file: '02.png', bytes: png(PNG_B).length, at: AT },
    ]);
    expect(readFileSync(join(inbox, 'view.png'))).toEqual(png(PNG_B));

    child.push('stdout', `${RESULT}\n`);
    child.finish({ code: 0 });
    await started.pending;

    expect(existsSync(inbox)).toBe(false);
    expect(started.results[0]?.exitReason).toBe('ok');
    const prompt = readFileSync(join(state.runFolder, 'runs', 'run-1', 'prompts', 'build.md'), 'utf8');
    expect(prompt).toContain(inbox);
    expect(prompt).toContain('FACTORY_SCREENSHOTS_DIR');
  });
});
