import type { ReactNode } from 'react';

import { formatUsdCents } from '../../../src/cost/format';
import { durationWords } from '../../../src/platform/duration';
import type { ExplorerBody } from '../../hooks/use-explorer';
import type { DetailRun } from '../../hooks/use-run-detail';
import { DASH, runTicket } from '../../format';
import { usageOf } from './explorer-usage';
import { SourceText } from './source-text';
import { bannerCommand, bannerLine, bannerTitle, note, stateBanner } from './step-detail.css';

const TRIGGERS = [
  { reason: 'no ui block', text: 'the repo config has no ui block' },
  { reason: 'ui.paths', text: 'the run has no mockup and no changed file matches ui.paths' },
  { reason: '--skip-explorer', text: 'the run was resumed with --skip-explorer' },
];

/** The rest of the stored next step. The commands in it are shown under the text, so the text ends before them. */
function nextStep(next: string | null): { text: string; command: string | null } | null {
  if (next === null) return null;
  // The command can have a flag, such as `--cap '+$2'`.
  const [, text, command] = /^(.*, then run) (factory resume .+?)\. To open the draft PR/.exec(next) ?? [];
  return text === undefined || command === undefined ? { text: next, command: null } : { text: `${text}:`, command };
}

function limitBanner({ check, criteria, ...explorer }: ExplorerBody, status: string) {
  const open = criteria.filter(({ own }) => !own).length;
  const hit = usageOf({ check, criteria, ...explorer }).find(({ id }) => id === check?.limit_hit);
  return {
    tone: 'amber',
    title: hit === undefined ? 'LIMIT REACHED' : `LIMIT REACHED \u00b7 ${hit.id === 'rounds' ? 'MODEL CALLS' : hit.label.toUpperCase()} ${hit.used} ${hit.limit?.replace(' rounds', '') ?? ''} (explorer.${hit.id})`,
    lines: [
      `The explorer stopped${check === null ? '' : ` after ${durationWords(check.duration_ms)} and ${check.cost_usd === null ? DASH : formatUsdCents(check.cost_usd)}`}. ${open === 1 ? '1 criterion was' : `${open} criteria were`} never checked.`,
      ...(explorer.next === null ? [] : [`The run is paused (${status}).`]),
    ],
  };
}

function failedBanner({ attempts, next }: ExplorerBody, status: string) {
  const last = attempts.at(-1);
  const twice = attempts.length > 1 && attempts.slice(-2).every((item) => item.status === 'failed');
  const failure = last?.failure ?? null;
  // `factory kill`, a cap and a write-scope breach stop the run too.
  const own = status === 'needs_human' && last?.status === 'failed';
  return {
    tone: 'attention',
    title: own ? `EXPLORER FAILED${twice ? ' TWICE' : ''} \u00b7 RUN STOPPED (${status})` : `RUN STOPPED (${status}) BEFORE THE EXPLORER FINISHED`,
    lines: last === undefined ? [] : [`Attempt ${last.attempt} ended ${last.exit_reason ?? last.status}${failure === null || next?.includes(failure) ? '.' : `: ${failure}`}`],
  };
}

function bannerOf(explorer: ExplorerBody, status: string): { tone: string; title: string; lines: string[] } | null {
  switch (explorer.state) {
    case 'limit': return limitBanner(explorer, status);
    case 'failed': return failedBanner(explorer, status);
    case 'login': return {
      tone: 'amber',
      title: `WAITING FOR LOGIN \u00b7 RUN PAUSED (${status})`,
      lines: [`Sign-in page: ${explorer.check?.login_url ?? 'not saved'}`],
    };
    case 'skipped': {
      const reason = explorer.skipped ?? '';
      return {
        tone: 'neutral',
        title: 'EXPLORER SKIPPED',
        lines: [`Reason: ${reason}`, `Other skip triggers: ${TRIGGERS.flatMap((trigger) => (reason.includes(trigger.reason) ? [] : [trigger.text])).join(', or ')}.`],
      };
    }
    case 'outdated': return {
      tone: 'neutral',
      title: 'NEW CHECK NOT STARTED',
      lines: ['The code was reviewed again after the last check, so what that check found no longer counts.'],
    };
    default: return null;
  }
}

/** Says why the explorer has no complete result, and which commands go on from there. The commands are text. */
export function ExplorerBanner({ run, explorer }: { run: DetailRun; explorer: ExplorerBody }): ReactNode {
  const banner = bannerOf(explorer, run.status ?? DASH);
  if (banner === null) return null;
  const resume = `factory resume ${runTicket(run)}`;
  const next = nextStep(explorer.next);
  return (
    <aside className={stateBanner} data-variant={banner.tone} data-testid="step-detail.explorer.banner">
      <p className={bannerTitle} data-testid="step-detail.explorer.banner.title">{banner.title}</p>
      {[...banner.lines, ...(next === null ? [] : [next.text])].map((line) => <p key={line} className={bannerLine}><SourceText text={line} /></p>)}
      {next === null || next.command === null ? null : (
        <p className={note} data-testid="step-detail.explorer.banner.commands">
          <code className={bannerCommand}>{next.command}</code>
          {` or skip the open checks: ${resume} --skip-explorer`}
        </p>
      )}
    </aside>
  );
}
