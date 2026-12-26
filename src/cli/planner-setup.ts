import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { createCursorAgentRuntime } from '../adapters/cursor-agent.js';
import { FACTORY_INIT_COMMAND, MODEL_MISSING_NEXT } from '../config/init-next.js';
import type { Config } from '../config/schema.js';
import { flowCaps } from '../cost/caps.js';
import type { CostOptions } from '../cost/types.js';
import type { EventLog } from '../event-log/open.js';
import type { Deps } from '../platform/deps.js';
import { refused } from '../platform/errors.js';
import { resolveFactoryPaths } from '../platform/paths.js';
import { createPosixProcessTable } from '../ports/process-table.js';
import { createPosixSpawner } from '../ports/spawner.js';
import type { WorkerRuntime } from '../worker-runtime/types.js';
import type { WriteScopeOptions } from '../write-scope/types.js';
import type { PlanCommandOptions } from './plan.js';

interface PlannerModelOptions {
  config: Config;
  model?: string;
  role?: 'planner' | 'builder' | 'reviewer' | 'filter';
}

interface PlannerBindingsOptions {
  env: NodeJS.ProcessEnv;
  deps: Deps;
  config: Config;
  flow: string;
  log: EventLog;
  runtime?: PlanCommandOptions['runtime'];
  writeScope?: WriteScopeOptions;
  cost?: CostOptions;
}

interface PlannerBindings {
  runtime: WorkerRuntime;
  writeScope: WriteScopeOptions;
  cost: CostOptions;
}

/** Write scope from the loaded config, with its scratch folder inside the factory home. */
function defaultWriteScope(env: NodeJS.ProcessEnv, config: Config): WriteScopeOptions {
  const tempDir = join(resolveFactoryPaths(env).home, 'tmp');
  mkdirSync(tempDir, { recursive: true });
  const { protected_globs, role_write_globs, snapshot_ignore } = config;
  return { config: { protected_globs, role_write_globs, snapshot_ignore }, tempDir };
}

/** The model of `role` (the planner by default): the injected one, else the configured one. A missing model is `model_missing`. */
export function plannerModel({ config, model, role = 'planner' }: PlannerModelOptions): string {
  const chosen = model ?? config.models[role]?.model;
  if (chosen === undefined) {
    throw refused({
      code: 'model_missing',
      message: `No ${role} model is configured.`,
      where: `models.${role}`,
      next: MODEL_MISSING_NEXT,
      nextCommand: FACTORY_INIT_COMMAND,
    });
  }
  return chosen;
}

/** The worker runtime, write scope and cost of a planner step: the injected ones, else the real ones. */
export function plannerBindings({
  env,
  deps,
  config,
  flow,
  log,
  runtime,
  writeScope,
  cost,
}: PlannerBindingsOptions): PlannerBindings {
  const processTable = createPosixProcessTable();
  const spawner = createPosixSpawner({ processTable, deps });
  return {
    runtime: runtime?.({ deps, log, spawner, processTable }) ?? createCursorAgentRuntime({ spawner, processTable, deps, eventLog: log }),
    writeScope: writeScope ?? defaultWriteScope(env, config),
    cost: cost ?? { rateTable: config.rate_table, minutes: flowCaps(config.caps, flow).minutes, expectedUsage: [] },
  };
}
