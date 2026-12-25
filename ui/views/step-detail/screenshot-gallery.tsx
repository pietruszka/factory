import { Link } from 'react-router';

import { RUN_STATUSES, type RunStatus } from '../../../src/event-log/schema';
import { emptyMark, emptyPanel, emptyTitle, emptyWhy, errorLine } from '../../components/empty-state.css';
import { Panel } from '../../components/panel';
import { SectionHeader } from '../../components/section-header';
import { StatusBadge } from '../../components/status-badge';
import { TextButton } from '../../components/text-button';
import type { ScreenshotsBody, ScreenshotShot } from '../../hooks/use-screenshots';
import { variant } from '../../format';
import { localClock, viewerZone } from './clock';
import {
  attempt,
  attempts,
  bannerGrid,
  bannerKey,
  bannerTitle,
  emptyPath,
  emptyPrompt,
  liveDot,
  liveLine,
  liveRest,
  liveWord,
  pendingBox,
  pendingRing,
  rowArrow,
  seqBadge,
  shotArrow,
  shotButton,
  shotCaption,
  shotCell,
  shotFilters,
  shotFrame,
  shotGrid,
  shotImg,
  shotMeta,
  shotName,
  shotOrder,
  shotPad,
  slotGrid,
  stack,
  partialBanner,
  stripFoot,
  trailRow,
  warnTitle,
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

function clock(at: string | null): string {
  return localClock(at, viewerZone());
}

function seqOf(shot: { sequence: number }): string {
  return String(shot.sequence).padStart(2, '0');
}

function nextShotName(shots: readonly { sequence: number }[]): string {
  const last = shots.length === 0 ? 0 : shots[shots.length - 1]?.sequence ?? 0;
  return `${String(last + 1).padStart(2, '0')}.png`;
}

function expiredSentence(dir: string, runId: string): string {
  const folder = dir.startsWith('runs/') ? `runs/${runId}/evidence/screenshots/` : 'evidence/screenshots/';
  return `factory clean removed ${folder} 30 days after ended_at.`;
}

function rowsOf<T>(items: readonly T[], size: number): T[][] {
  const rows: T[][] = [];
  for (let index = 0; index < items.length; index += size) rows.push(items.slice(index, index + size));
  return rows;
}

function ShotButton({ shot, short, badge, column, onOpen }: {
  shot: ScreenshotShot;
  short: boolean;
  badge: boolean;
  column?: number;
  onOpen: (file: string) => void;
}) {
  const placed = column === undefined ? undefined : { gridColumn: column, gridRow: '1 / span 3' };
  return (
    <button type="button" className={column === undefined ? shotButton : `${shotButton} ${shotCell}`} style={placed} onClick={() => onOpen(shot.file)}>
      <span className={shotFrame}>
        {badge ? <span className={seqBadge}>{seqOf(shot)}</span> : null}
        <img className={shotImg} alt="" src={shot.url} />
      </span>
      {short ? (
        <span className={shotCaption}>
          <span className={shotName} data-testid={`step-detail.screenshots.shot.${shot.file}`}>{shot.file}</span>
          <span className={shotMeta}>{` \u00b7 ${clock(shot.at)}`}</span>
        </span>
      ) : (
        <>
          <span className={shotName} data-testid={`step-detail.screenshots.shot.${shot.file}`}>{shot.file}</span>
          <span className={shotMeta}>{`${clock(shot.at)}  \u00b7  ${shot.width}\u00d7${shot.height}  \u00b7  ${shotSize(shot.bytes)}`}</span>
        </>
      )}
    </button>
  );
}

function ShotTrail({ shots, onOpen }: { shots: readonly ScreenshotShot[]; onOpen: (file: string) => void }) {
  return (
    <div>
      {rowsOf(shots, 3).map((row, rowIndex) => (
        <div key={row[0]?.file ?? rowIndex}>
          {rowIndex === 0 ? null : (
            <div className={rowArrow} aria-hidden="true"><span className={shotArrow} style={{ gridColumn: 1 }}>{'\u2193'}</span></div>
          )}
          <div className={trailRow}>
            {row.flatMap((shot, index) => {
              const column = index * 2 + 1;
              const arrow = index === 0 ? null : (
                <span key={`${shot.file}-next`} className={shotArrow} style={{ gridColumn: column - 1 }} aria-hidden="true">{'\u2192'}</span>
              );
              return [arrow, <ShotButton key={shot.file} shot={shot} short={false} badge column={column} onOpen={onOpen} />];
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

export function ScreenshotGallery({ body, failed, runId, attempt: current, chips, startedAt, endedAt, outputsState, exitReason, runStatus, conversation, onConversation, onOpen }: {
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
      ? `runs/${runId}/conversations/${conversation.stem}.ndjson \u2192 Conversation`
      : 'Conversation \u2192';
    return (
      <div className={emptyPanel}>
        <div className={emptyMark} aria-hidden="true">{'\u2205'}</div>
        <h2 className={emptyTitle} data-testid="step-detail.screenshots.empty">No screenshots saved for this step</h2>
        <p className={emptyWhy}>This build step attempt did not use the browser, so no browser MCP screenshots were taken.</p>
        <p className={emptyPrompt}>
          {'The conversation is still here: '}
          <TextButton testId="step-detail.screenshots.empty.conversation" onClick={onConversation}>{label}</TextButton>
        </p>
      </div>
    );
  }
  if (body.state === 'expired') {
    const removed = body.removed_files > 0 && body.removed_at !== null
      ? `${body.dir}/ \u00b7 ${body.removed_files} files were saved \u00b7 removed ${body.removed_at.slice(0, 10)}`
      : null;
    return (
      <div className={emptyPanel}>
        <div className={emptyMark} aria-hidden="true">{'\u2205'}</div>
        <h2 className={emptyTitle} data-testid="step-detail.screenshots.expired">Screenshots expired</h2>
        <p className={emptyWhy}>{expiredSentence(body.dir, runId)}</p>
        {removed === null ? null : <p className={emptyPath}>{removed}</p>}
      </div>
    );
  }
  const live = body.state === 'running';
  const partial = !live && outputsState === 'stopped' && body.shots.length > 0;
  const tone = variant(runStatus);
  const reason = exitReason !== null && (RUN_STATUSES as readonly string[]).includes(exitReason) ? exitReason as RunStatus : null;
  const pillTone = variant(reason ?? runStatus);
  const first = body.shots[0];
  const last = body.shots[body.shots.length - 1];
  const slotted = live || partial;
  const trail = !slotted && body.shots.length > 1;
  const nextName = nextShotName(body.shots);
  return (
    <div className={stack}>
      {body.shots.length === 0 ? null : (
        <div className={shotFilters}>
          <span className={shotMeta}>attempt</span>
          <div className={attempts}>
            {chips.map((chip) => {
              const label = chip.count === null ? `attempt ${chip.attempt}` : `attempt ${chip.attempt} \u00b7 ${chip.count}`;
              const id = `step-detail.screenshots.attempt.${chip.attempt}`;
              if (String(chip.attempt) === current) return <span key={chip.attempt} className={attempt} aria-current="page" data-testid={id}>{label}</span>;
              return <Link key={chip.attempt} className={attempt} data-testid={id} to={`/runs/${runId}/steps/build/${chip.attempt}?tab=screenshots`}>{label}</Link>;
            })}
          </div>
          {trail && first !== undefined && last !== undefined ? (
            <span className={shotOrder}>{`order ${seqOf(first)} \u2192 ${seqOf(last)} \u00b7 oldest first \u00b7 click a screenshot to open it full-res`}</span>
          ) : null}
        </div>
      )}
      <Panel className={shotPad}>
        {live ? (
          <p className={liveLine} data-testid="step-detail.screenshots.live">
            <span className={liveDot} />
            <span className={liveWord}>{'live \u00b7 capturing'}</span>
            <span className={liveRest}>{`running since ${clock(startedAt)} \u00b7 each browser screenshot is saved as it is taken`}</span>
          </p>
        ) : null}
        {trail ? <ShotTrail shots={body.shots} onOpen={onOpen} /> : (
          <div className={slotted ? slotGrid : shotGrid}>
            {body.shots.map((shot) => (
              <ShotButton key={shot.file} shot={shot} short={slotted} badge={!slotted} onOpen={onOpen} />
            ))}
            {live ? (
              <div className={shotButton}>
                <div className={pendingBox} data-state="live">
                  <span className={pendingRing} aria-hidden="true" />
                  <span data-testid="step-detail.screenshots.pending">{`waiting for ${nextName}`}</span>
                </div>
                <span className={shotMeta}>{'next capture \u00b7 pending'}</span>
              </div>
            ) : null}
            {partial ? (
              <div className={shotButton}>
                <div className={pendingBox} data-state="stopped">
                  <span>{`${nextName} \u00b7 not captured`}</span>
                </div>
                <span className={shotMeta} data-testid="step-detail.screenshots.pending">stopped before capture</span>
              </div>
            ) : null}
          </div>
        )}
        {partial ? (
          <aside className={partialBanner} data-variant={tone === 'attention' ? 'attention' : 'amber'}>
            <SectionHeader variant="step">
              <p className={`${bannerTitle} ${warnTitle}`} data-variant={tone} data-testid="step-detail.screenshots.stopped">STOPPED · PARTIAL SCREENSHOT TRAIL</p>
              <p className={shotMeta}>{clock(endedAt)}</p>
            </SectionHeader>
            <div className={bannerGrid}>
              <span className={bannerKey}>STOP REASON</span>
              <span>
                <StatusBadge tone={pillTone} size="step" dot>{exitReason ?? runStatus ?? '\u2013'}</StatusBadge>
                {exitReason === null ? null : ` exit_reason ${exitReason}`}
              </span>
              <span className={bannerKey}>SCREENSHOTS</span>
              <span>{`${body.shots.length} kept up to the stop \u00b7 ${body.dir}/`}</span>
            </div>
          </aside>
        ) : null}
      </Panel>
      {!slotted && first !== undefined && last !== undefined ? (
        <p className={stripFoot}>{`${body.dir}/${first.file} \u2026 ${last.file} \u00b7 capture order \u00b7 full-res PNG \u00b7 kept 30 days`}</p>
      ) : null}
    </div>
  );
}
