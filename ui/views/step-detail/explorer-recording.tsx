import type { CSSProperties } from 'react';

import { EditorLink } from '../../components/editor-link';
import { Panel } from '../../components/panel';
import { SectionHeader } from '../../components/section-header';
import { DASH, videoClock } from '../../format';
import type { ExplorerBody } from '../../hooks/use-explorer';
import { NoVideo } from './explorer-files';
import { attempt as attemptChip, attempts as attemptRow, bigPlay, explorePlain, note, playButton, playerBar, playerBox, playerMark, playerRange, playerScrub, playerStage, playerTime, recordingCard, roundOverlay, speedButton } from './step-detail.css';
import type { Player } from './use-player';

const ID = 'step-detail.explorer.recording';

function PlayIcon({ playing }: { playing: boolean }) {
  return <svg viewBox="0 0 14 14" width="14" height="14" aria-hidden="true" fill="currentColor"><path d={playing ? 'M2 0h4v14H2zM8 0h4v14H8z' : 'M2 0l11 7-11 7z'} /></svg>;
}

function Video({ url, player, several }: { url: string; player: Player; several: boolean }) {
  const { attempt, time, length, playing, rounds, round } = player;
  // Before the browser knows the length, the scrubber reaches as far as the last round.
  const end = length ?? Math.max(time, rounds.at(-1)?.seconds ?? 0);
  const share = (seconds: number): number => (end === 0 ? 0 : Math.min(1, seconds / end));
  return (
    <div className={playerBox}>
      <div className={playerStage}>
        {/* The recording has no sound, so there is nothing to caption. */}
        <video
          key={attempt}
          ref={player.video}
          src={url}
          muted
          playsInline
          preload="metadata"
          data-testid={`${ID}.video`}
          onClick={player.toggle}
          onTimeUpdate={(event) => player.onTime(event.currentTarget.currentTime)}
          onSeeked={(event) => player.onTime(event.currentTarget.currentTime)}
          onDurationChange={(event) => player.onLength(event.currentTarget.duration)}
          onPlay={() => player.onPlaying(true)}
          onPause={() => player.onPlaying(false)}
          onError={() => player.onBroken(url)}
        />
        <span className={roundOverlay} data-testid={`${ID}.now`}>
          {[...(several ? [`attempt ${attempt}`] : []), ...(round === null ? [] : [`round ${round}`]), videoClock(time)].join(' \u00b7 ')}
        </span>
        {playing ? null : <span className={bigPlay} aria-hidden="true"><PlayIcon playing={false} /></span>}
      </div>
      <div className={playerBar}>
        <button type="button" className={playButton} aria-label={playing ? 'Pause' : 'Play'} data-testid={`${ID}.play`} onClick={player.toggle}><PlayIcon playing={playing} /></button>
        <span className={playerTime} data-testid={`${ID}.time`}>{`${videoClock(time)} / ${length === null ? DASH : videoClock(length)}`}</span>
        <div className={playerScrub}>
          {rounds.map(({ round: number, seconds }) => (
            <span key={number} className={playerMark} data-testid={`${ID}.mark.${number}`} style={{ '--at': share(seconds) } as CSSProperties} />
          ))}
          <input
            type="range"
            className={playerRange}
            aria-label="Position in the recording"
            aria-valuetext={videoClock(time)}
            min={0}
            max={end}
            step="any"
            value={time}
            style={{ '--at': share(time) } as CSSProperties}
            data-testid={`${ID}.scrub`}
            onChange={(event) => player.show(attempt, Number(event.currentTarget.value))}
          />
        </div>
        <button type="button" className={speedButton} aria-label={`Playback speed ${player.speed}`} data-testid={`${ID}.speed`} onClick={player.nextSpeed}>{`${player.speed}\u00d7`}</button>
      </div>
    </div>
  );
}

/** The recording of one attempt, and a chip per attempt when there are more. */
export function ExplorerRecording({ explorer, player }: { explorer: ExplorerBody; player: Player }) {
  const { attempts, state } = explorer;
  const { shown, attempt } = player;
  if (shown === undefined) return null;
  const video = player.plays(attempt) ? shown.video : null;
  const partial = state === 'login' && attempts.at(-1) === shown ? 'partial, up to the login page' : 'local file, read-only';
  return (
    <section className={explorePlain}>
      <SectionHeader title="Recording" variant="step"><p className={note}>{video === null ? 'local files, read-only' : <><EditorLink root="run" path={video.path}>{video.path}</EditorLink>{` \u00b7 attempt ${attempt} \u00b7 ${partial}`}</>}</p></SectionHeader>
      <Panel className={recordingCard}>
        {attempts.length < 2 ? null : (
          <div className={attemptRow}>
            {attempts.map((item) => (
              <button key={item.attempt} type="button" className={attemptChip} aria-pressed={item.attempt === attempt} data-testid={`${ID}.attempt-${item.attempt}`} onClick={() => player.show(item.attempt, 0)}>
                {`attempt ${item.attempt}${player.lengthOf(item.attempt) === null ? '' : ` \u00b7 ${videoClock(player.lengthOf(item.attempt) ?? 0)}`}`}
              </button>
            ))}
            <span className={note}>one recording per attempt</span>
          </div>
        )}
        {video === null ? <NoVideo attempt={shown} broken={player.unplayable} /> : <Video url={video.url} player={player} several={attempts.length > 1} />}
      </Panel>
    </section>
  );
}
