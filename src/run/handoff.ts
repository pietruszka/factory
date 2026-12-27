import { existsSync, readFileSync } from 'node:fs';

import type { EventLogReadOnly } from '../event-log/open.js';
import { FactoryError, refused } from '../platform/errors.js';
import type { TicketKey } from '../platform/ticket-key.js';
import type { Ticket } from '../ports/ticket-source.js';
import { openRunFolder, type Refinement } from '../run-folder/folder.js';
import { assertTicketUnchanged, changedTicketFields, readTicketSnapshot } from '../run-folder/intake.js';
import { findApprovedRefinement, findOpenRun } from '../run-state/find-run.js';
import { pauseNext } from '../run-state/pre-approval-next.js';
import { latestPause } from './mockup-approval.js';

interface HandoffInput {
  env: NodeJS.ProcessEnv;
  repo: string;
  ticket: TicketKey;
  reader: EventLogReadOnly;
  /** The ticket as it is now. */
  fetched: Ticket;
}

interface Handoff {
  refinement: Refinement;
  /** The numbered list of `refined-acs.md`. */
  acceptanceCriteria: string;
}

/** An open flow C run has nothing approved to plan from. */
function assertNotPending({ repo, ticket, reader }: HandoffInput): void {
  const open = findOpenRun(reader, repo, ticket);
  if (open?.flow !== 'C') return;
  const paused = open.status === 'awaiting_mockup_approval';
  const next = paused
    ? pauseNext(ticket)
    : open.status === 'changes_requested'
      ? `Finish the revision with factory resume ${ticket} --changes --note "...".`
      : `Check the run with factory status ${ticket}.`;
  throw refused({
    code: 'refinement_not_approved',
    message: `Flow C run ${open.runId} of ${ticket} is ${open.status}, not approved, so there is nothing to plan from. ${next}`,
    where: `runs.status (${open.runId})`,
    next,
    nextCommand: paused ? `factory resume ${ticket} --approve` : `factory status ${ticket}`,
  });
}

/**
 * FAC-259: what `factory plan` takes over from the approved flow C run, read from its run folder and event log only.
 * Undefined when the ticket has no flow C run to hand over. Refuses (exit 2) a run that is not approved, a ticket
 * that changed since the refinement read it, and a file that is gone.
 */
export function readHandoff(input: HandoffInput): Handoff | undefined {
  const { env, repo, ticket, reader, fetched } = input;
  assertNotPending(input);
  const runId = findApprovedRefinement(reader, repo, ticket);
  if (runId === undefined) return undefined;

  const again = `Run factory refine ${ticket} again. If it says no refinement is needed, label the ticket refinement first.`;
  const refuse = (code: string, message: string) =>
    refused({ code, message: `${message} ${again}`, where: `flow C run ${runId}`, next: again, nextCommand: `factory refine ${ticket}` });

  const snapshot = readTicketSnapshot({ env, repo, ticket, runId });
  if (snapshot === undefined) throw refuse('refinement_incomplete', `Flow C run ${runId} has no readable ticket.json.`);
  try {
    assertTicketUnchanged(snapshot, fetched);
  } catch (error) {
    if (!(error instanceof FactoryError) || error.code !== 'ticket_changed') throw error;
    const changed = changedTicketFields(snapshot.ticket, fetched).join(', ');
    throw refuse('ticket_changed', `${ticket} changed after flow C run ${runId} read it (${changed || 'stored digest'}).`);
  }

  const folder = openRunFolder(env, { repo, ticket }).run(runId);
  const pause = latestPause(reader, runId);
  if (pause === undefined) throw refuse('refinement_incomplete', `Flow C run ${runId} has no record of what was approved.`);
  const pngs = pause.mockup?.pngs ?? [];
  const missing = [folder.decisions.path, folder.refinedAcs.path, ...pngs].find((path) => !existsSync(path));
  if (missing !== undefined) throw refuse('refinement_incomplete', `The approved file ${missing} is gone.`);
  // The section `renderRefinedAcs` writes, up to the next heading.
  const acceptanceCriteria = /^## Acceptance criteria\n+([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(readFileSync(folder.refinedAcs.path, 'utf8'))?.[1]?.trim();
  if (acceptanceCriteria === undefined || acceptanceCriteria === '') {
    throw refuse('refinement_incomplete', `${folder.refinedAcs.path} has no acceptance criteria.`);
  }
  return {
    acceptanceCriteria,
    refinement: {
      decisions: folder.decisions.path,
      refined_acs: folder.refinedAcs.path,
      mockup_pngs: pngs,
      accepted_answers: pause.questions.map(({ question, recommended }) => ({ question, answer: recommended })),
    },
  };
}
