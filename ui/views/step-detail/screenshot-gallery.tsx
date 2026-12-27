import { EmptyPanel, QueryState } from '../../components/empty-state';
import { Panel } from '../../components/panel';
import { StatusBadge } from '../../components/status-badge';
import { TextButton } from '../../components/text-button';
import type { ConversationBody } from '../../hooks/use-conversation';
import type { DetailRun, DetailStep } from '../../hooks/use-run-detail';
import type { StepFiles } from '../../hooks/use-run-step';
import type { ScreenshotsBody, ScreenshotShot } from '../../hooks/use-screenshots';
import { byteSize, DASH, runStatusOf, variant } from '../../format';
import { AttemptChips } from './attempt-chips';
import { localClock, viewerZone } from './clock';
import { seqOf, ShotThumb } from './shot-thumb';
import { StopBanner } from './stop-banner';
import {
  emptyPrompt,
  liveDot,
  liveLine,
  liveRest,
  liveWord,
  pendingBox,
  pendingRing,
  rowArrow,
  shotArrow,
  shotButton,
  shotCell,
  shotFilters,
  shotGrid,
  shotMeta,
  shotOrder,
  shotPad,
  slotGrid,
  stack,
  stripFoot,
  trailRow,
} from './step-detail.css';

export function shotLabel(shot: ScreenshotShot): string {
  return `${shot.width}\u00d7${shot.height} \u00b7 ${byteSize(shot.bytes)}`;
}

function clock(at: string | null): string {
  return localClock(at, viewerZone());
}

function nextShotName(shots: readonly { sequence: number }[]): string {
  const last = shots.length === 0 ? 0 : shots[shots.length - 1]?.sequence ?? 0;
  return `${String(last + 1).padStart(2, '0')}.png`;
}

function rowsOf<T>(items: readonly T[], size: number): T[][] {
  const rows: T[][] = [];
  for (let index = 0; index < items.length; index += size) rows.push(items.slice(index, index + size));
  return rows;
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
              return [arrow, <ShotThumb key={shot.file} shot={shot} className={shotCell} style={{ gridColumn: column, gridRow: '1 / span 3' }} onOpen={onOpen} />];
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

export function ScreenshotGallery({ run, row, files, body, failed, chips, conversation, onConversation, onOpen }: {
  run: DetailRun;
  row: DetailStep;
  files: StepFiles;
  body: ScreenshotsBody | null | undefined;
  failed: boolean;
  chips: readonly { attempt: number; count: number | null }[];
  conversation: ConversationBody | null;
  onConversation: () => void;
  onOpen: (file: string) => void;
}) {
  if (failed) return <QueryState error testId="step-detail.screenshots.error">could not load screenshots</QueryState>;
  if (body === undefined) return null;
  if (body === null || body.state === 'empty') {
    const label = conversation?.empty_reason === null
      ? `runs/${run.run_id}/conversations/${conversation.stem}.ndjson \u2192 Conversation`
      : 'Conversation \u2192';
    return (
      <EmptyPanel
        as="h2"
        title="No screenshots saved for this step"
        why="This build step attempt did not use the browser, so no browser MCP screenshots were taken."
        titleTestId="step-detail.screenshots.empty"
      >
        <p className={emptyPrompt}>
          {'The conversation is still here: '}
          <TextButton testId="step-detail.screenshots.empty.conversation" onClick={onConversation}>{label}</TextButton>
        </p>
      </EmptyPanel>
    );
  }
  const exitReason = files.outputs.exit_reason ?? row.exit_reason;
  const live = body.state === 'running';
  const partial = !live && files.outputs.state === 'stopped' && body.shots.length > 0;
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
          <AttemptChips
            current={String(row.attempt)}
            chips={chips.map((chip) => ({
              attempt: chip.attempt,
              label: chip.count === null ? `attempt ${chip.attempt}` : `attempt ${chip.attempt} \u00b7 ${chip.count}`,
              to: `/runs/${run.run_id}/steps/build/${chip.attempt}?tab=screenshots`,
              testId: `step-detail.screenshots.attempt.${chip.attempt}`,
            }))}
          />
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
            <span className={liveRest}>{`running since ${clock(row.started_at)} \u00b7 each browser screenshot is saved as it is taken`}</span>
          </p>
        ) : null}
        {trail ? <ShotTrail shots={body.shots} onOpen={onOpen} /> : (
          <div className={slotted ? slotGrid : shotGrid}>
            {body.shots.map((shot) => (
              <ShotThumb key={shot.file} shot={shot} short={slotted} onOpen={onOpen} />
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
          <StopBanner
            look="screenshots"
            tone={variant(run.status)}
            title="STOPPED · PARTIAL SCREENSHOT TRAIL"
            testId="step-detail.screenshots.stopped"
            at={clock(row.ended_at)}
            rows={[
              {
                label: 'STOP REASON',
                value: (
                  <span>
                    <StatusBadge tone={variant(runStatusOf(exitReason) ?? run.status)} size="step" dot>{exitReason ?? run.status ?? DASH}</StatusBadge>
                    {exitReason === null ? null : ` exit_reason ${exitReason}`}
                  </span>
                ),
              },
              { label: 'SCREENSHOTS', value: <span>{`${body.shots.length} kept up to the stop \u00b7 ${body.dir}/`}</span> },
            ]}
          />
        ) : null}
      </Panel>
      {!slotted && first !== undefined && last !== undefined ? (
        <p className={stripFoot}>{`${body.dir}/${first.file} \u2026 ${last.file} \u00b7 capture order \u00b7 full-res PNG`}</p>
      ) : null}
    </div>
  );
}
