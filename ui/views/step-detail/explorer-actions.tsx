import { Fragment } from 'react';

import { EmptyPanel } from '../../components/empty-state';
import { Panel } from '../../components/panel';
import { SectionHeader } from '../../components/section-header';
import { attemptsOf, DASH, localClock, videoClockMs } from '../../format';
import type { ExplorerAttempt, ExplorerBody } from '../../hooks/use-explorer';
import type { DetailRun } from '../../hooks/use-run-detail';
import { StepsJson } from './explorer-files';
import { nameOf } from './round-title';
import { actionName, actionResult, actionRow, attemptGroups, emptyBox, explorePlain, groupHead, groupTitle, note, playingLabel, checkTitle, roundBlock, roundName, timeChip } from './step-detail.css';
import type { Player } from './use-player';

type Action = ExplorerBody['actions'][number];

function titleOf({ attempt, status, exit_reason }: ExplorerAttempt, { state, check, attempts }: ExplorerBody) {
  const last = attempts.at(-1)?.attempt === attempt;
  // The saved number of model calls is for the whole check, so it says something about a lone attempt only.
  const rounds = attempts.length > 1 || check === null ? '' : ` \u00b7 ${check.model_calls} ${check.model_calls === 1 ? 'ROUND' : 'ROUNDS'}`;
  if (status === 'failed') return { tone: 'attention', title: `ATTEMPT ${attempt}${rounds} \u00b7 FAILED${exit_reason === null ? '' : ` (${exit_reason})`}` };
  if (last && state === 'limit') return { tone: 'amber', title: `ATTEMPT ${attempt}${rounds} (LIMIT HIT)` };
  if (last && state === 'login') return { tone: 'amber', title: `ATTEMPT ${attempt}${rounds} (PAUSED FOR LOGIN)` };
  return { tone: 'accent', title: `ATTEMPT ${attempt}${rounds}` };
}

function Row({ item, first, playing, clock, onShow }: { item: Action; first: boolean; playing: boolean; clock: string; onShow?: () => void }) {
  const name = nameOf(item);
  const cells = (
    <>
      <span className={roundName}>{first ? `round ${item.round}` : ''}</span>
      {onShow === undefined || item.at_ms === null ? null : <span className={timeChip} data-state={playing ? 'playing' : undefined}>{clock}</span>}
      <span className={actionName}>{name}</span>
      {playing ? <span className={playingLabel}>{'\u25b6 playing'}</span> : null}
      <span className={actionResult} data-variant={item.result === 'done' ? 'ok' : 'amber'}>{item.result}</span>
    </>
  );
  return onShow === undefined || item.at_ms === null
    ? <div className={actionRow} data-look="plain">{cells}</div>
    : <button type="button" className={actionRow} aria-current={playing || undefined} aria-label={`round ${item.round}, ${name}, ${item.result}, show the video at ${clock}`} onClick={onShow}>{cells}</button>;
}

export function ExplorerActions({ run, explorer, player }: { run: DetailRun; explorer: ExplorerBody; player: Player }) {
  const { state, progress, attempts, actions } = explorer;
  const id = 'step-detail.explorer.actions';
  const steps = attemptsOf(run.steps, 'explore-1');
  return (
    <section className={explorePlain}>
      <SectionHeader title="Actions" variant="step"><p className={note}><StepsJson />{' \u00b7 by attempt and round'}</p></SectionHeader>
      {progress === 'missing' || progress === 'invalid' ? (
        <EmptyPanel
          title={progress === 'missing' ? 'explore/steps.json is missing' : 'explore/steps.json is damaged'}
          why="The actions, the recordings and what was used of the limits cannot be read. The rest of this page comes from the event log."
          testId={`${id}.gap`}
        />
      ) : actions.length === 0 ? (
        <Panel className={emptyBox}>
          <p className={note} data-testid={`${id}.empty`}>{state === 'skipped' ? 'No actions ran. The explorer was skipped before it started the browser.' : 'No actions saved yet.'}</p>
        </Panel>
      ) : (
        <Panel className={attemptGroups}>
          {attempts.map((attempt) => {
            const own = actions.filter((action) => action.attempt === attempt.attempt);
            const step = steps.find((item) => item.attempt === attempt.attempt);
            const { tone, title } = titleOf(attempt, explorer);
            const rounds = [...new Set(own.map(({ round }) => round))];
            const plays = player.plays(attempt.attempt);
            return (
              <section key={attempt.attempt} data-testid={`${id}.attempt-${attempt.attempt}`}>
                <div className={groupHead} data-look="ruled">
                  <h3 className={groupTitle} data-variant={tone}>{title}</h3>
                  {step === undefined ? null : <p className={note}>{`started ${localClock(step.started_at)} \u00b7 ended ${localClock(step.ended_at)} \u00b7 ${step.exit_reason ?? step.status}`}</p>}
                </div>
                {own.length === 0 ? <p className={note}>No actions saved for this attempt.</p> : null}
                {rounds.map((round) => {
                  const items = own.filter((action) => action.round === round);
                  /** One round can run several checks. The first action of each gets a title above it, but a round of one action stays one line. */
                  const titled = (index: number): boolean => items.length > 1 && items[index]?.title !== undefined && items[index].title !== items[index - 1]?.title;
                  return (
                    <div key={round} className={roundBlock} data-testid={`step-detail.explorer.round.${attempt.attempt}-${round}`}>
                      {items.map((item, index) => (
                        <Fragment key={`${item.action}-${String(index)}`}>
                          {titled(index) ? <h4 className={checkTitle}><span className={roundName}>{index === 0 ? `round ${round}` : ''}</span>{item.title}</h4> : null}
                          <Row item={item} first={index === 0 && !titled(0)} playing={plays && player.action === item} clock={item.at_ms === null ? DASH : videoClockMs(player.clockAt(attempt.attempt, item.at_ms))} onShow={plays ? () => player.showAction(item) : undefined} />
                        </Fragment>
                      ))}
                    </div>
                  );
                })}
              </section>
            );
          })}
        </Panel>
      )}
    </section>
  );
}
