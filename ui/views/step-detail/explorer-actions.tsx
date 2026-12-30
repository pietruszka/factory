import { EmptyPanel } from '../../components/empty-state';
import { Panel } from '../../components/panel';
import { SectionHeader } from '../../components/section-header';
import { attemptsOf, localClock, videoClock } from '../../format';
import type { ExplorerAttempt, ExplorerBody } from '../../hooks/use-explorer';
import type { DetailRun } from '../../hooks/use-run-detail';
import { StepsJson } from './explorer-files';
import { actionName, actionResult, actionRow, attemptGroups, emptyBox, explorePlain, groupHead, groupTitle, note, playingLabel, roundBlock, roundName, timeChip } from './step-detail.css';
import { leadIn, type Player } from './use-player';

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

/** The action with the element it used in place of the ref, when the explorer saved it. */
const nameOf = ({ action, target }: Action): string => (target === undefined ? action : action.replace(/ (f\d+)?e\d+$/, () => ` ${target}`));

function Row({ item, first, playing, onShow }: { item: Action; first: boolean; playing: boolean; onShow?: (seconds: number) => void }) {
  const name = nameOf(item);
  const cells = (
    <>
      <span className={roundName}>{first ? `round ${item.round}` : ''}</span>
      {onShow === undefined || item.at_ms === null ? null : <span className={timeChip} data-state={playing ? 'playing' : undefined}>{videoClock(item.at_ms / 1000)}</span>}
      <span className={actionName}>{name}</span>
      {playing && first ? <span className={playingLabel}>{'\u25b6 playing'}</span> : null}
      <span className={actionResult} data-variant={item.result === 'done' ? 'ok' : 'amber'}>{item.result}</span>
    </>
  );
  const at = item.at_ms;
  return onShow === undefined || at === null
    ? <div className={actionRow} data-look="plain">{cells}</div>
    : <button type="button" className={actionRow} aria-current={playing || undefined} aria-label={`round ${item.round}, ${name}, ${item.result}, show the video at ${videoClock(at / 1000)}`} onClick={() => onShow(leadIn(at))}>{cells}</button>;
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
            const onShow = player.plays(attempt.attempt) ? (seconds: number) => player.show(attempt.attempt, seconds) : undefined;
            return (
              <section key={attempt.attempt} data-testid={`${id}.attempt-${attempt.attempt}`}>
                <div className={groupHead} data-look="ruled">
                  <h3 className={groupTitle} data-variant={tone}>{title}</h3>
                  {step === undefined ? null : <p className={note}>{`started ${localClock(step.started_at)} \u00b7 ended ${localClock(step.ended_at)} \u00b7 ${step.exit_reason ?? step.status}`}</p>}
                </div>
                {own.length === 0 ? <p className={note}>No actions saved for this attempt.</p> : null}
                {rounds.map((round) => {
                  const playing = player.plays(attempt.attempt) && player.attempt === attempt.attempt && player.round === round;
                  return (
                    <div key={round} className={roundBlock} data-state={playing ? 'playing' : undefined} data-testid={`step-detail.explorer.round.${attempt.attempt}-${round}`}>
                      {own.filter((action) => action.round === round).map((item, index) => (
                        <Row key={`${item.action}-${String(index)}`} item={item} first={index === 0} playing={playing} onShow={onShow} />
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
