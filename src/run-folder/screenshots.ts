import { createHash } from 'node:crypto';
import { appendFileSync, chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';

import type { Deps } from '../platform/deps.js';
import { isJsonRecord, jsonText, type JsonRecord, type JsonValue } from '../platform/json.js';
import { isWithinOrSamePath } from '../platform/path-helpers.js';
import { DIR_MODE, FILE_MODE } from './files.js';
import { openRunFolder } from './folder.js';
import { assertSlug, isSlug, runFolderPath } from './path.js';

export interface OpenScreenshotsOptions {
  env: NodeJS.ProcessEnv;
  repo: string;
  ticket: string;
  /** Already `promptStem(stepId, attempt)`. */
  step: string;
  deps: Deps;
}

export interface ScreenshotTap {
  /** Absolute inbox under `os.tmpdir()`. The child may write PNGs here. */
  readonly dir: string;
  onChunk(stream: 'stdout' | 'stderr', text: string): void;
  /** Flushes a trailing stdout line, copies any inbox PNG, and removes `dir`. A second call does nothing. */
  onClose(): void;
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const DATA_PNG = 'data:image/png;base64,';
// shortcut: MCP image/png only, upgrade when a build browser returns JPEG and the owner wants that file kept.
const BROWSER_TOOL = /browser|screenshot|playwright/i;

function pngBytes(bytes: Buffer): Buffer | undefined {
  if (bytes.length < PNG_SIGNATURE.length || !bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) return undefined;
  return bytes;
}

function decodePng(data: string): Buffer | undefined {
  return pngBytes(Buffer.from(data, 'base64'));
}

function pngField(record: JsonRecord): string | undefined {
  const mime = jsonText.safeParse(record.mimeType);
  const data = jsonText.safeParse(record.data);
  if (!mime.success || mime.data !== 'image/png' || !data.success) return undefined;
  return data.data;
}

function pngsFromContent(content: JsonValue): Buffer[] {
  if (!Array.isArray(content)) return [];
  const found: Buffer[] = [];
  for (const item of content) {
    if (!isJsonRecord(item)) continue;
    const wrapped = isJsonRecord(item.image) ? pngField(item.image) : undefined;
    const plain = item.type === 'image' ? pngField(item) : undefined;
    const data = wrapped ?? plain;
    if (data === undefined) continue;
    const png = decodePng(data);
    if (png !== undefined) found.push(png);
  }
  return found;
}

function pngsFromCursor(record: JsonRecord): Buffer[] {
  if (record.type !== 'tool_call' || record.subtype !== 'completed') return [];
  const toolCall = isJsonRecord(record.tool_call) ? record.tool_call : undefined;
  const mcp = toolCall !== undefined && isJsonRecord(toolCall.mcpToolCall) ? toolCall.mcpToolCall : undefined;
  if (mcp === undefined) return [];
  const result = isJsonRecord(mcp.result) ? mcp.result : undefined;
  const success = result !== undefined && isJsonRecord(result.success) ? result.success : undefined;
  if (success === undefined || success.content === undefined) return [];
  return pngsFromContent(success.content);
}

function pngsFromOpenCode(record: JsonRecord): Buffer[] {
  if (record.type !== 'tool_use') return [];
  const part = isJsonRecord(record.part) ? record.part : undefined;
  const tool = part === undefined ? undefined : jsonText.safeParse(part.tool);
  if (part === undefined || tool === undefined || !tool.success || !BROWSER_TOOL.test(tool.data)) return [];
  const state = isJsonRecord(part.state) ? part.state : undefined;
  if (state === undefined || state.status !== 'completed' || !Array.isArray(state.attachments)) return [];
  const found: Buffer[] = [];
  for (const attachment of state.attachments) {
    if (!isJsonRecord(attachment)) continue;
    const mime = jsonText.safeParse(attachment.mime);
    if (mime.success && mime.data !== 'image/png') continue;
    const url = jsonText.safeParse(attachment.url);
    if (!url.success || !url.data.startsWith(DATA_PNG)) continue;
    const png = decodePng(url.data.slice(DATA_PNG.length));
    if (png !== undefined) found.push(png);
  }
  return found;
}

function pngsInLine(line: string): Buffer[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return [];
  }
  if (!isJsonRecord(parsed)) return [];
  const cursor = pngsFromCursor(parsed);
  return cursor.length > 0 ? cursor : pngsFromOpenCode(parsed);
}

/**
 * Incremental `evidence/screenshots/<step>/<nn>.png` for one build attempt.
 * The directory is created on the first PNG. A step with none leaves it absent.
 * The inbox is under the OS temp dir so a browser MCP `filePath` can write it without touching the worktree.
 */
export function openScreenshots(options: OpenScreenshotsOptions): ScreenshotTap {
  const { env, repo, ticket, step, deps } = options;
  assertSlug('step', step);
  const runFolder = openRunFolder(env, { repo, ticket }).require();
  const root = join(runFolder, 'evidence', 'screenshots');
  const folder = join(root, step);
  const digest = createHash('sha256').update(`${runFolder}\0${step}`).digest('hex').slice(0, 24);
  const inbox = join(tmpdir(), 'factory-shots', digest);
  mkdirSync(inbox, { recursive: true, mode: DIR_MODE });
  chmodSync(inbox, DIR_MODE);
  let next = 1;
  let pending = '';
  let closed = false;
  // Same bytes in one attempt are one file. A later attempt opens a new tap.
  const seenHashes = new Set<string>();
  // shortcut: seen key is path plus size and mtimeMs, so a rewrite that keeps both is skipped; upgrade when a live inbox rewrite is dropped.
  const seenInbox = new Map<string, string>();

  const save = (bytes: Buffer): void => {
    // shortcut: pad width 2, so 100.png is the hundredth file, upgrade when a listing must stay fixed-width past 99.
    const n = String(next).padStart(2, '0');
    const name = `${n}.png`;
    mkdirSync(folder, { recursive: true, mode: DIR_MODE });
    chmodSync(root, DIR_MODE);
    chmodSync(folder, DIR_MODE);
    const dest = join(folder, name);
    const temp = join(folder, `.${name}.tmp`);
    try {
      writeFileSync(temp, bytes, { mode: FILE_MODE });
      chmodSync(temp, FILE_MODE);
      renameSync(temp, dest);
      chmodSync(dest, FILE_MODE);
    } catch (error) {
      try {
        unlinkSync(temp);
      } catch {
        // The temp file was already gone.
      }
      throw error;
    }
    next += 1;
    const index = join(folder, 'index.ndjson');
    const record = { n, file: name, bytes: bytes.length, at: deps.toIso(deps.now()) };
    appendFileSync(index, `${JSON.stringify(record)}\n`, { mode: FILE_MODE });
    chmodSync(index, FILE_MODE);
  };

  const keep = (bytes: Buffer): void => {
    const hash = createHash('sha256').update(bytes).digest('hex');
    if (seenHashes.has(hash)) return;
    save(bytes);
    seenHashes.add(hash);
  };

  const insideInbox = (file: string): boolean => {
    let inboxReal: string;
    let fileReal: string;
    try {
      inboxReal = realpathSync(inbox);
      fileReal = realpathSync(file);
    } catch {
      return false;
    }
    return fileReal === inboxReal || fileReal.startsWith(`${inboxReal}${sep}`);
  };

  // shortcut: a file is ingested when it has a PNG signature; a truncated PNG that already has the signature can be stored; upgrade when a live run saves a truncated file.
  // shortcut: screenshots of 2_000_000 bytes or more that the MCP server saves to its own temp path, outside this inbox, are not copied; upgrade when a live full-page shot is dropped that way.
  const ingest = (): void => {
    let names: string[];
    try {
      names = readdirSync(inbox);
    } catch {
      return;
    }
    for (const name of names) {
      if (!name.endsWith('.png')) continue;
      const path = join(inbox, name);
      if (!insideInbox(path)) continue;
      let stat: ReturnType<typeof statSync>;
      try {
        stat = statSync(path);
      } catch {
        continue;
      }
      if (!stat.isFile()) continue;
      const stamp = `${stat.size}:${stat.mtimeMs}`;
      if (seenInbox.get(path) === stamp) continue;
      let bytes: Buffer;
      try {
        bytes = readFileSync(path);
      } catch {
        continue;
      }
      if (pngBytes(bytes) === undefined) continue;
      try {
        keep(bytes);
      } catch {
        // A full disk or a bad rename must not fail the step.
        continue;
      }
      // Inbox files stay until onClose removes the directory, so a builder ls still sees the PNG.
      seenInbox.set(path, stamp);
    }
  };

  const takeLine = (line: string): void => {
    if (line === '') return;
    for (const png of pngsInLine(line)) {
      try {
        keep(png);
      } catch {
        // A full disk or a bad rename must not fail the step.
      }
    }
    ingest();
  };

  return {
    dir: inbox,
    onChunk(stream, text) {
      if (stream !== 'stdout' || closed) return;
      pending += text;
      const parts = pending.split('\n');
      pending = parts.pop() ?? '';
      for (const line of parts) takeLine(line);
    },
    onClose() {
      if (closed) return;
      closed = true;
      try {
        const tail = pending;
        pending = '';
        takeLine(tail);
        ingest();
      } catch {
        // A full disk or a bad rename must not fail the step.
      }
      try {
        rmSync(inbox, { recursive: true, force: true });
      } catch {
        // The inbox was already gone.
      }
    },
  };
}

export interface ScreenshotLocation {
  /** Absolute directory that passed the containment check, or the lexical legacy path when neither directory exists. */
  readonly dir: string;
  /** Posix path relative to the run folder. Never an absolute path. */
  readonly relative: string;
}

function containedDir(base: string, relative: string): string | undefined {
  const absolute = join(base, ...relative.split('/'));
  if (!existsSync(absolute)) return undefined;
  try {
    const root = realpathSync(base);
    const dir = realpathSync(absolute);
    if (dir === root || !isWithinOrSamePath(root, dir)) return undefined;
    return dir;
  } catch {
    return undefined;
  }
}

/**
 * The attempt's screenshot directory. Prefers `runs/<runId>/evidence/screenshots/<stem>` when that directory
 * exists and stays inside the run folder, otherwise the flat `evidence/screenshots/<stem>`. Creates nothing.
 */
export function screenshotDir(
  env: NodeJS.ProcessEnv,
  ids: { repo: string; ticket: string; runId: string; stem: string },
): ScreenshotLocation | undefined {
  const { repo, ticket, runId, stem } = ids;
  if (!isSlug(repo) || !isSlug(ticket) || !isSlug(runId) || !isSlug(stem)) return undefined;
  const base = runFolderPath(env, repo, ticket);
  const perRun = `runs/${runId}/evidence/screenshots/${stem}`;
  const legacy = `evidence/screenshots/${stem}`;
  const preferred = containedDir(base, perRun);
  if (preferred !== undefined) return { dir: preferred, relative: perRun };
  const flat = containedDir(base, legacy);
  if (flat !== undefined) return { dir: flat, relative: legacy };
  return { dir: join(base, 'evidence', 'screenshots', stem), relative: legacy };
}
