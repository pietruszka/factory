import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { z } from 'zod';

import { openBudget } from '../cost/budget.js';
import type { CostOptions } from '../cost/types.js';
import { FactoryError } from '../platform/errors.js';
import type { JsonValue } from '../platform/json.js';
import { connectFigcraft, type FigcraftClient } from '../ports/figcraft.js';
import { createNodeArgs, findOverlaps, MOCKUP_OUTPUT_SCHEMA, mockupPrompt, parseMockupSpec, type MockupSpec } from '../refine/mockup-spec.js';
import { DIR_MODE } from '../run-folder/files.js';
import { openRunFolder } from '../run-folder/folder.js';
import { runSteps, type RunStepsOptions } from '../run-state/step-runner.js';
import type { Run } from '../session/run.js';
import type { WorkerRuntime } from '../worker-runtime/types.js';
import type { WriteScopeOptions } from '../write-scope/types.js';
import { checkedRuntime, stepReply } from './checked-step.js';

/** The first drawing, then two revisions when layers overlap. */
const ATTEMPTS = 3;
const FRAME_GAP = 80;

export interface MockupInput {
  /** The phase the run draws in: `mockup` the first time, `changes_requested` for a revision a person asked for. */
  phase: 'mockup' | 'changes_requested';
  bindings: { runtime: WorkerRuntime; writeScope: WriteScopeOptions; cost: CostOptions };
  worktree: string;
  packPath: string;
  model: string;
  /** `figcraft.command` of the config. */
  command: string | undefined;
  /** Paths inside the run folder. */
  references: readonly string[];
  /** Added to the prompt, for example a person's review comments. */
  extra?: string;
  /** Comment threads to resolve in the file when this version is saved. */
  resolveComments?: readonly number[];
}

export interface MockupResult {
  versionId: string;
  versionName: string;
  /** The `.figcraft` file. */
  file: string;
  /** The top-level frames of this version, in FigCraft's ids. */
  frameIds: number[];
  pngs: string[];
  pdfs: string[];
}

const createdSchema = z.object({ id: z.number() });
const versionSchema = z.object({ id: z.union([z.string(), z.number()]) });
const openedSchema = z.object({
  document: z.object({
    currentPage: z.number(),
    pages: z.array(z.object({ id: z.number(), children: z.array(z.object({ id: z.number() })).default([]) })),
  }),
});

/** Opens the file and returns the ids of its top-level layers. */
export async function openMockup(figcraft: FigcraftClient, file: string): Promise<number[]> {
  const { document } = openedSchema.parse(await figcraft.callTool('open_file', { path: file }));
  return document.pages.find((page) => page.id === document.currentPage)?.children.map((child) => child.id) ?? [];
}

/** Draws `spec` into a new document, or into the frames' place in the existing file, and saves nothing. */
async function draw(figcraft: FigcraftClient, file: string, spec: MockupSpec): Promise<{ frameIds: number[]; overlaps: string[] }> {
  if (existsSync(file)) {
    // Earlier frames go, their saved versions and the file's comments stay.
    const ids = await openMockup(figcraft, file);
    if (ids.length > 0) await figcraft.callTool('run_command', { command: 'edit.delete', params: { ids } });
  }
  const frameIds: number[] = [];
  const overlaps: string[] = [];
  let x = 0;
  for (const frame of spec.frames) {
    const args = createNodeArgs({ type: 'frame', x, y: 0, ...frame });
    const { id } = createdSchema.parse(await figcraft.callTool('create_node', args));
    frameIds.push(id);
    overlaps.push(...findOverlaps(await figcraft.callTool('get_node', { id, depth: 32 })));
    x += frame.width + FRAME_GAP;
  }
  return { frameIds, overlaps };
}

const slug = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'frame';

/** Saves the named version and the file, then exports one PNG and one PDF per frame. */
async function publish(
  figcraft: FigcraftClient,
  input: { file: string; exportDir: string; number: number; versionName: string; frameIds: number[]; spec: MockupSpec; resolveComments: readonly number[] },
): Promise<MockupResult> {
  const { file, exportDir, number, versionName, frameIds, spec } = input;
  // In the same save as the version, so an answered comment is not sent to the model again.
  for (const id of input.resolveComments) await figcraft.callTool('run_command', { command: 'comment.resolve', params: { id } });
  const version = versionSchema.parse(await figcraft.callTool('run_command', { command: 'file.saveVersion', params: { name: versionName } }));
  // A version is kept only once the file is saved.
  await figcraft.callTool('save_file', { path: file });
  mkdirSync(exportDir, { recursive: true, mode: DIR_MODE });
  const pngs: string[] = [];
  const pdfs: string[] = [];
  for (const [index, id] of frameIds.entries()) {
    const stem = join(exportDir, `v${number}-${index + 1}-${slug(spec.frames[index]?.name ?? '')}`);
    for (const [format, paths] of [['png', pngs], ['pdf', pdfs]] as const) {
      const path = `${stem}.${format}`;
      await figcraft.callTool('export', { ids: [id], format, path });
      paths.push(path);
    }
  }
  return { versionId: String(version.id), versionName, file, frameIds, pngs, pdfs };
}

/**
 * Flow C `mockup`: a read-only step replies with the frames, factory draws them through FigCraft, and overlapping layers send
 * the step back. Returns the saved version; the caller moves the run on.
 */
export async function runMockup(run: Run, input: MockupInput): Promise<MockupResult> {
  const { env, deps, log, reader } = run.context;
  const { runId, repo, ticket } = run;
  const folder = openRunFolder(env, { repo, ticket }).run(runId);
  const number = 1 + reader.query("SELECT 1 FROM events WHERE run_id = ? AND type = 'mockup_exported'", runId).length;
  const budget = openBudget(run, input.bindings.cost);
  const writeScope: RunStepsOptions['writeScope'] = {
    ...input.bindings.writeScope,
    // Everything is protected: the model draws nothing itself.
    config: { ...input.bindings.writeScope.config, protected_globs: ['**'] },
  };
  let overlaps: string[] = [];
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    const stepId = attempt === 1 ? `mockup-v${number}` : `mockup-v${number}-fix${attempt - 1}`;
    const extra = [input.extra, ...(overlaps.length === 0 ? [] : [`Your last drawing had overlapping layers. Fix them:\n${overlaps.join('\n')}`])]
      .filter((part) => part !== undefined)
      .join('\n');
    const stored: MockupSpec[] = [];
    const outcome = await runSteps({
      run,
      runtime: checkedRuntime(
        input.bindings.runtime,
        (value: JsonValue | undefined) => {
          const parsed = parseMockupSpec(value);
          return parsed.ok ? { ok: true, value: parsed.spec } : parsed;
        },
        stored,
      ),
      phase: input.phase,
      cwd: input.worktree,
      writeScope,
      budget,
      // A retry after a failed export has no stored drawing, so the step runs again.
      rerun: [stepId],
      steps: [
        {
          stepId,
          role: 'planner',
          model: input.model,
          prompt: mockupPrompt({
            packPath: input.packPath,
            decisionsPath: folder.decisions.path,
            criteriaPath: folder.refinedAcs.path,
            references: input.references,
            extra: extra === '' ? undefined : extra,
          }),
          readOnly: true,
          outputSchema: MOCKUP_OUTPUT_SCHEMA,
        },
      ],
    });
    const spec = stepReply({ outcome, stored, phase: input.phase, stepId, ticket, reader, runId });
    const figcraft = await connectFigcraft({ command: input.command ?? 'figcraft-cli', root: folder.path, env, deps });
    try {
      const drawn = await draw(figcraft, folder.figcraft.file, spec);
      overlaps = drawn.overlaps;
      if (overlaps.length > 0) continue;
      const result = await publish(figcraft, {
        file: folder.figcraft.file,
        exportDir: folder.figcraft.exportDir,
        number,
        versionName: `${ticket} v${number}`,
        frameIds: drawn.frameIds,
        spec,
        resolveComments: input.resolveComments ?? [],
      });
      log.appendEvent({
        run_id: runId,
        type: 'mockup_exported',
        payload: { version_id: result.versionId, version_name: result.versionName, file: result.file, pngs: result.pngs, pdfs: result.pdfs },
      });
      return result;
    } finally {
      figcraft.close();
    }
  }
  throw new FactoryError({
    code: 'mockup_overlap',
    message: `The mockup of ${ticket} still has overlapping layers after ${ATTEMPTS} drawings. ${overlaps.slice(0, 5).join('; ')}`,
    where: 'mockup',
    next: `Abandon it with factory abandon ${ticket}, then run factory refine ${ticket} again.`,
    nextCommand: `factory abandon ${ticket}`,
    exitCode: 1,
  });
}
