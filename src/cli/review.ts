import { loadConfig } from '../config/load.js';
import { normaliseOrigin } from '../config/origin.js';
import type { CostOptions } from '../cost/types.js';
import type { GateRunner } from '../gates/gate.js';
import { createSystemDeps } from '../platform/deps.js';
import { refused } from '../platform/errors.js';
import { jsonText } from '../platform/json.js';
import { parsePullRequestUrl } from '../platform/run-key.js';
import { parseTicketKey } from '../platform/ticket-key.js';
import { loadModelCatalogFromCli } from '../preflight/models.js';
import type { CodeHost } from '../ports/code-host.js';
import { createGhCodeHost } from '../ports/gh-code-host.js';
import { createPlatform, type Platform } from '../ports/platform.js';
import { runCommand } from '../ports/run-command.js';
import { createGateCommandRunner, runShellCommand } from '../ports/shell-command.js';
import { enterReview } from '../run/review-intake.js';
import { createSandboxCodeHost, isSandboxCheckout, SANDBOX_SLUG } from '../sandbox/sandbox-ports.js';
import { runGit } from '../worktree/git.js';
import type { CommandRunner } from '../worktree/install.js';
import { checkoutRoot, repoNameFromFile } from './checkout.js';
import { defaultTicketSource, type PlanCommandOptions } from './plan.js';
import type { CommandDef } from './router.js';
import { runGitVersion } from './version-check.js';

type ReviewCommandOptions = Pick<PlanCommandOptions, 'deps' | 'source' | 'run' | 'probe' | 'loadCatalog' | 'runtime'> & {
  /** Reads the pull request. Without it the command goes through gh. */
  codeHost?: CodeHost;
  /** The clipboard. Without it the command uses this OS's tools. */
  platform?: (warn: (message: string) => void) => Platform;
  /** Runs the repo's install command. Without it the command goes through the shell. */
  installRun?: CommandRunner;
  /** Runs one gate command. Without it the command goes through the shell with a timeout. */
  gateRun?: GateRunner;
  /** For a test; production uses the flow F caps from the config. */
  cost?: CostOptions;
};

const EXAMPLE = 'factory review https://github.com/owner/repo/pull/7';

/** `factory review <url>`: reads a pull request and its ticket, runs the gates on the PR head and drafts a review. */
export function createReviewCommand(options: ReviewCommandOptions = {}): CommandDef {
  return {
    description: 'Review a pull request: run the gates on its head and check the ticket criteria.',
    positionals: ['url'],
    options: { ticket: { type: 'string' } },
    run: async ({ positionals, values, cwd, packageVersion }) => {
      const given = positionals[0] ?? '';
      const pull = parsePullRequestUrl(given);
      if (pull === undefined) {
        throw refused({
          code: 'pull_request_url_invalid',
          message: `"${given}" is not a GitHub pull request URL.`,
          where: 'url',
          next: `Pass the URL of the pull request, for example \`${EXAMPLE}\`.`,
        });
      }
      const override = jsonText.safeParse(values.ticket).data;
      const ticket = override === undefined ? undefined : parseTicketKey(override, `${EXAMPLE} --ticket FE-123`);

      const env = process.env;
      const checkout = checkoutRoot(env, cwd, 'review');
      const loaded = loadConfig({ env, repoPath: checkout });
      const remote = runGit(env, checkout, ['remote', 'get-url', 'origin'], { profile: 'isolated' });
      // The sample has no origin. Its one pull request is a local branch.
      const sandbox = pull.slug === SANDBOX_SLUG && isSandboxCheckout(env, checkout);
      const origin = sandbox ? `github.com/${SANDBOX_SLUG}` : remote.ok ? normaliseOrigin(remote.stdout) : undefined;
      // GitHub owner and repo names ignore case. The URL takes the origin's spelling, so one PR has one run key.
      if (origin?.toLowerCase() !== `github.com/${pull.slug}`.toLowerCase()) {
        throw refused({
          code: 'pull_request_repo_mismatch',
          message: `The pull request is in ${pull.slug}, and the origin of ${checkout} is ${origin ?? 'not set'}.`,
          where: checkout,
          next: `Run \`factory review\` from a checkout of ${pull.slug}.`,
        });
      }
      const deps = options.deps ?? createSystemDeps();
      return enterReview({
        env,
        deps,
        checkout,
        repo: repoNameFromFile(loaded.files.repo),
        config: loaded.config,
        configHash: loaded.hash.digest,
        url: `https://${origin}/pull/${pull.number}`,
        slug: origin.slice('github.com/'.length),
        number: pull.number,
        remote: sandbox ? '.' : 'origin',
        ticket,
        packageVersion,
        source: options.source ?? defaultTicketSource(env, checkout, options.run),
        codeHost: options.codeHost ?? (sandbox ? createSandboxCodeHost({ env, checkout }) : createGhCodeHost({ run: options.run ?? runCommand })),
        platform: options.platform ?? ((warn) => createPlatform(process.platform, { run: options.run ?? runCommand, warn })),
        probe: options.probe ?? { processVersion: process.version, runGitVersion },
        loadCatalog: options.loadCatalog ?? ((clis, wanted) => loadModelCatalogFromCli(clis, wanted, env)),
        installRun: options.installRun ?? runShellCommand,
        gateRun: options.gateRun ?? createGateCommandRunner(deps),
        runtime: options.runtime,
        cost: options.cost,
      });
    },
  };
}

export const reviewCommand: CommandDef = createReviewCommand();
