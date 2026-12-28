#!/usr/bin/env node
// A stand-in for `figcraft-cli mcp`: the tools factory calls, over stdio. Every call is appended to `<write root>/figcraft-calls.jsonl`.
import { appendFileSync, existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline';

const args = process.argv.slice(2);
const root = realpathSync(args[args.indexOf('--automation-write-root') + 1]);
const log = (entry) => appendFileSync(join(root, 'figcraft-calls.jsonl'), `${JSON.stringify(entry)}\n`);
log({ args, env: Object.keys(process.env).sort() });

let doc = { nextId: 2, frames: [], versions: [], comments: [] };

const inside = (path) => {
  const full = resolve(path);
  if (!realpathSync(dirname(full)).concat(sep).startsWith(root + sep)) throw new Error(`automation path rejected: ${path}`);
  return full;
};

const create = ({ children = [], ...node }, origin) => {
  const x = origin.x + (node.x ?? 0);
  const y = origin.y + (node.y ?? 0);
  const id = doc.nextId++;
  return {
    id,
    name: node.name,
    absoluteBounds: { x, y, width: node.width, height: node.height },
    children: children.map((child) => create(child, { x, y })),
  };
};

const tools = {
  open_file: ({ path }) => {
    doc = JSON.parse(readFileSync(inside(path), 'utf8'));
    return { document: { currentPage: 1, pages: [{ id: 1, children: doc.frames.map(({ id }) => ({ id })) }] } };
  },
  create_node: (node) => {
    const made = create(node, { x: 0, y: 0 });
    doc.frames.push(made);
    return { id: made.id };
  },
  get_node: ({ id }) => doc.frames.find((frame) => frame.id === id),
  set_properties: ({ ids, props }) => {
    for (const id of ids) {
      const frame = doc.frames.find((each) => each.id === id);
      if (frame === undefined) throw new Error(`no layer ${id}`);
      Object.assign(frame, props);
    }
    return { ids };
  },
  run_command: ({ command, params }) => {
    if (command === 'comment.list') return { comments: doc.comments.filter((comment) => !comment.resolved) };
    if (command === 'comment.resolve') {
      doc.comments.find((comment) => comment.id === params.id).resolved = true;
      return { ok: true };
    }
    if (command === 'file.saveVersion') {
      doc.versions.push(params.name);
      return { id: `version-${doc.versions.length}`, name: params.name };
    }
    if (command === 'edit.delete') {
      doc.frames = doc.frames.filter((frame) => !params.ids.includes(frame.id));
      return { deleted: params.ids.length };
    }
    throw new Error(`unknown command: ${command}`);
  },
  save_file: ({ path }) => {
    writeFileSync(inside(path), JSON.stringify(doc));
    return { ok: true };
  },
  export: ({ path, format }) => {
    if (!existsSync(dirname(inside(path)))) throw new Error('no folder');
    writeFileSync(path, `fake ${format}`);
    return { path };
  },
};

const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);

createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  if (method === 'initialize') return send({ id, result: { protocolVersion: params.protocolVersion, capabilities: {} } });
  log({ tool: params.name, arguments: params.arguments });
  try {
    send({ id, result: { content: [{ type: 'text', text: JSON.stringify(tools[params.name](params.arguments)) }], isError: false } });
  } catch (error) {
    send({ id, result: { content: [{ type: 'text', text: error.message }], isError: true } });
  }
});
