import { loadConfig } from '../config/load.js';
import type { CostOptions } from '../cost/types.js';
import type { EventLog } from '../event-log/open.js';
import type { GateRunner } from '../gates/gate.js';
import { createSystemDeps, type Deps } from '../platform/deps.js';
import { FactoryError } from '../platform/errors.js';
import { jsonText } from '../platform/json.js';
import { parseTicketKey, type TicketKey } from '../platform/ticket-key.js';
import { loadModelCatalogFromCli, type ModelCatalogLoader } from '../preflight/models.js';
import { videoCheck, type BrowserDriver } from '../ports/browser-session.js';
import { createAcliTicketSource } from '../ports/acli-ticket-source.js';
import type { CodeHost } from '../ports/code-host.js';
import { createGhCodeHost } from '../ports/gh-code-host.js';
import type { ProcessTable } from '../ports/process-table.js';
import { runCommand, type RunCommand } from '../ports/run-command.js';
import type { Spawner } from '../ports/spawner.js';
import type { TicketSource } from '../ports/ticket-source.js';
import type { UiPorts } from '../ports/ui-browser.js';
import { createSandboxTicketSource, isSandboxCheckout } from '../sandbox/sandbox-ports.js';
import { enterTicket } from '../run/enter.js';
import { readEvidenceInput } from '../run-folder/evidence-input.js';
import { readMockupInput } from '../run-folder/mockup-input.js';
import type { WorkerRuntime } from '../worker-runtime/types.js';
import type { CommandRunner } from '../worktree/install.js';
import { runGitVersion, type EnvironmentProbe } from './version-check.js';
import type { WriteScopeOptions } from '../write-scope/types.js';
import { abandonOpenRun } from './abandon.js';
import { checkoutRoot, repoNameOf } from './checkout.js';
import type { CommandDef } from './router.js';

export interface PlanCommandOptions {
  deps?: Deps;
  /** The ticket system. Without it the ticket is read through the default ticket source. */
  source?: TicketSource;
  /** Runs the live ticket source when no `source` is injected. Ignored when `source` is given. */
  run?: RunCommand;
  /** Receives the log the command just opened, so a fake shares that connection. */
  runtime?: (bindings: { deps: Deps; log: EventLog; spawner: Spawner; processTable: ProcessTable }) => WorkerRuntime;
  model?: string;
  probe?: EnvironmentProbe;
  loadCatalog?: ModelCatalogLoader;
  writeScope?: WriteScopeOptions;
  /** Asked by preflight whether a browser session can record video. */
  pages?: Pick<BrowserDriver, 'hasVideo'>;
}

interface TicketEnterInput<Command> {
  command: Command;
  ticket: TicketKey;
  /** The value of `--evidence`. */
  evidence: unknown;
  /** The value of `--mockup`. */
  mockup: unknown;
  cwd: string;
  packageVersion: string;
}

/** acli, except that the unpacked sample serves its own scripted tickets. */
export function defaultTicketSource(env: NodeJS.ProcessEnv, checkout: string, run: RunCommand = runCommand): TicketSource {
  const live = createAcliTicketSource({ run });
  return isSandboxCheckout(env, checkout) ? createSandboxTicketSource(live) : live;
}

/**
 * Everything `enterTicket` and `enterRefine` need: the process environment, the checkout and its config, and the defaults for the
 * ports the options leave out. The one place `factory plan`, `factory run` and `factory refine` resolve them, so they cannot drift.
 */
export function ticketEnterOptions<Command extends 'plan' | 'run' | 'refine'>(
  options: PlanCommandOptions & { installRun?: CommandRunner; gateRun?: GateRunner; ui?: UiPorts | undefined; cost?: CostOptions; codeHost?: CodeHost },
  { command, ticket, evidence, mockup, cwd, packageVersion }: TicketEnterInput<Command>,
) {
  const evidenceFile = jsonText.safeParse(evidence).data;
  const mockupFile = jsonText.safeParse(mockup).data;
  const env = process.env;
  const deps = options.deps ?? createSystemDeps();
  const checkout = checkoutRoot(env, cwd, command);
  const repo = repoNameOf(env, checkout);
  const loaded = loadConfig({ env, repoPath: checkout });
  return {
    command,
    env,
    deps,
    checkout,
    repo,
    config: loaded.config,
    configHash: loaded.hash.digest,
    ticket,
    // Read here, so a refused file stops the command before `--replace` abandons a run.
    evidence: evidenceFile === undefined ? undefined : readEvidenceInput(cwd, evidenceFile),
    mockup: mockupFile === undefined ? undefined : readMockupInput(cwd, mockupFile),
    packageVersion,
    source: options.source ?? defaultTicketSource(env, checkout, options.run),
    runtime: options.runtime,
    model: options.model,
    probe: options.probe ?? { processVersion: process.version, runGitVersion },
    loadCatalog: options.loadCatalog ?? ((clis, wanted) => loadModelCatalogFromCli(clis, wanted, env)),
    writeScope: options.writeScope,
    pages: options.pages,
    installRun: options.installRun,
    gateRun: options.gateRun,
    ui: options.ui,
    cost: options.cost,
    codeHost: options.codeHost ?? createGhCodeHost({ run: options.run ?? runCommand }),
  };
}

/** `factory plan <ticket>`: preflight, intake and the plan step, then wait for approval. */
export function createPlanCommand(options: PlanCommandOptions = {}): CommandDef {
  return {
    description: 'Plan a ticket: snapshot it, write plan.md and wait for approval.',
    positionals: ['ticket'],
    options: { replace: { type: 'boolean' }, evidence: { type: 'string' }, mockup: { type: 'string' } },
    run: async ({ positionals, values, cwd, packageVersion }) => {
      const ticket = parseTicketKey(positionals[0] ?? '', 'factory plan FE-123');
      const { evidence, mockup } = values;
      const enter = ticketEnterOptions(options, { command: 'plan', ticket, evidence, mockup, cwd, packageVersion });
      if (values.replace === true) {
        try {
          await abandonOpenRun({
            env: enter.env,
            deps: enter.deps,
            factoryVersion: packageVersion,
            repo: enter.repo,
            ticket,
            reason: 'superseded',
          });
        } catch (error) {
          // Nothing to abandon is the same as a first plan.
          if (!(error instanceof FactoryError) || error.code !== 'run_not_found') throw error;
        }
      }
      return enterTicket(enter);
    },
  };
}

export const planCommand: CommandDef = createPlanCommand({ pages: videoCheck });
