import { Link } from 'react-router';

import type { RunStatus } from '../../../src/event-log/schema';
import type { ScreenshotsBody, ScreenshotShot } from '../../hooks/use-screenshots';
import { variant } from '../run-list/display';
import { localClock, viewerZone } from './clock';
import {
  bannerTitle,
  emptyLink,
  emptyMark,
  emptyPanel,
  emptyTitle,
  emptyWhy,
  errorLine,
  liveDot,
  shotButton,
  shotFrame,
  shotGrid,
  shotImg,
  shotMeta,
  shotName,
  statusPill,
  partialBanner,
  pendingSlot,
  stack,
} from './step-detail.css';

/** Byte size for a screenshot. Kept here so the conversation label stays as it is. */
export function shotSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) {
    const kb = bytes / 1024;
    const figure = kb >= 10 ? String(Math.round(kb)) : kb.toFixed(1);
    return `${figure} KB`;
  }
  const mb = bytes / (1024 * 1024);
  const figure = mb >= 10 ? String(Math.round(mb)) : mb.toFixed(1);
  return `${figure} MB`;
}

export function shotLabel(shot: ScreenshotShot): string {
  return `${shot.width}\u00d7${shot.height} \u00b7 ${shotSize(shot.bytes)}`;
}

function nextShotName(shots: readonly { sequence: number }[]): string {
  const last = shots.length === 0 ? 0 : shots[shots.length - 1]?.sequence ?? 0;
  return `${String(last + 1).padStart(2, '0')}.png`;
}

function expiredSentence(dir: string, runId: string): string {
  const folder = dir.startsWith('runs/') ? `runs/${runId}/evidence/screenshots/` : 'evidence/screenshots/';
  return `factory clean removed ${folder} 30 days after ended_at.`;
}

export function ScreenshotGallery({ body, failed, runId, attempt, chips, startedAt, endedAt, outputsState, exitReason, runStatus, conversation, onConversation, onOpen }: {
  body: ScreenshotsBody | null | undefined;
  failed: boolean;
  runId: string;
  attempt: string;
  chips: readonly { attempt: number; count: number | null }[];
  startedAt: string | null;
  endedAt: string | null;
  outputsState: 'running' | 'stopped' | 'no_changes' | null;
  exitReason: string | null;
  runStatus: RunStatus | null;
  conversation: { stem: string; linked: boolean } | null;
  onConversation: () => void;
  onOpen: (file: string) => void;
}) {
  if (failed) return <p className={errorLine} data-testid="step-detail.screenshots.error">could not load screenshots</p>;
  if (body === undefined) return null;
  if (body === null || body.state === 'empty') {
    const label = conversation?.linked === true
      ? `conversations/${conversation.stem}.ndjson \u2192 Conversation`
      : 'Conversation \u2192';
    return (
      <div className={emptyPanel}>
        <div className={emptyMark}>png</div>
        <h2 className={emptyTitle} data-testid="step-detail.screenshots.empty">No screenshots saved for this step</h2>
        <p className={emptyWhy}>This build step attempt did not use the browser, so no browser MCP screenshots were taken.</p>
        <button type="button" className={emptyLink} data-testid="step-detail.screenshots.empty.conversation" onClick={onConversation}>{label}</button>
      </div>
    );
  }
  if (body.state === 'expired') {
    const removed = body.removed_files > 0 && body.removed_at !== null
      ? `${body.dir}/ \u00b7 ${body.removed_files} files were saved \u00b7 removed ${body.removed_at.slice(0, 10)}`
      : null;
    return (
      <div className={emptyPanel}>
        <div className={emptyMark}>png</div>
        <h2 className={emptyTitle} data-testid="step-detail.screenshots.expired">Screenshots expired</h2>
        <p className={emptyWhy}>{expiredSentence(body.dir, runId)}</p>
        {removed === null ? null : <p className={emptyWhy}>{removed}</p>}
      </div>
    );
  }
  const live = body.state === 'running';
  const partial = !live && outputsState === 'stopped' && body.shots.length > 0;
  const tone = variant(runStatus);
  const first = body.shots[0];
  const last = body.shots[body.shots.length - 1];
  const pending = live
    ? `waiting for ${nextShotName(body.shots)}`
    : partial ? 'stopped before capture' : null;
  return (
    <div className={stack}>
      {body.shots.length === 0 ? null : (
        <div className={stack}>
          {chips.map((chip) => {
            const label = chip.count === null ? `attempt ${chip.attempt}` : `attempt ${chip.attempt} \u00b7 ${chip.count}`;
            const id = `step-detail.screenshots.attempt.${chip.attempt}`;
            if (String(chip.attempt) === attempt) return <span key={chip.attempt} className={statusPill} aria-current="page" data-testid={id}>{label}</span>;
            return <Link key={chip.attempt} data-testid={id} to={`/runs/${runId}/steps/build/${chip.attempt}?tab=screenshots`}>{label}</Link>;
          })}
        </div>
      )}
      {live ? (
        <p data-testid="step-detail.screenshots.live"><span className={liveDot} />{'live \u00b7 capturing'}</p>
      ) : null}
      {live ? <p>{`running since ${localClock(startedAt, viewerZone())} \u00b7 each browser screenshot is saved as it is taken`}</p> : null}
      {partial ? (
        <aside className={partialBanner} data-variant={tone === 'attention' ? 'attention' : 'amber'}>
          <p className={bannerTitle} data-testid="step-detail.screenshots.stopped">STOPPED · PARTIAL SCREENSHOT TRAIL</p>
          <p>
            STOP REASON
            {' '}
            <span className={statusPill} data-variant={tone}>{runStatus ?? '\u2013'}</span>
            {exitReason === null ? null : ` ${exitReason}`}
          </p>
          <p>{`${body.shots.length} kept up to the stop \u00b7 ${body.dir}/`}</p>
          <p>{localClock(endedAt, viewerZone())}</p>
        </aside>
      ) : null}
      {first === undefined || last === undefined ? null : (
        <p>{`order ${first.file} \u2192 ${last.file} \u00b7 oldest first \u00b7 click a screenshot to open it full-res`}</p>
      )}
      <div className={shotGrid}>
        {body.shots.map((shot) => (
          <button key={shot.file} type="button" className={shotButton} onClick={() => onOpen(shot.file)}>
            <span className={shotFrame}><img className={shotImg} alt={shot.file} src={shot.url} /></span>
            <span className={shotName} data-testid={`step-detail.screenshots.shot.${shot.file}`}>{shot.file}</span>
            <span className={shotMeta}>{localClock(shot.at, viewerZone())}</span>
            <span className={shotMeta}>{shotLabel(shot)}</span>
          </button>
        ))}
      </div>
      {pending === null ? null : <p className={pendingSlot} data-testid="step-detail.screenshots.pending">{pending}</p>}
      {live && pending !== null ? <p>{'next capture \u00b7 pending'}</p> : null}
      {first === undefined || last === undefined ? null : (
        <p>{`${body.dir}/${first.file} \u2026 ${last.file} \u00b7 capture order \u00b7 full-res PNG \u00b7 kept 30 days`}</p>
      )}
    </div>
  );
}
