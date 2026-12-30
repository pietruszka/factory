import type { ReactNode } from 'react';

import { EditorLink } from '../../components/editor-link';
import { Panel } from '../../components/panel';
import { SectionHeader } from '../../components/section-header';
import { byteSize, DASH } from '../../format';
import type { ExplorerAttempt, ExplorerBody } from '../../hooks/use-explorer';
import { emptyBox, exploreAbout, exploreFile, exploreFileName, exploreFiles, exploreFileSize, explorePlain, note } from './step-detail.css';

const NO_VIDEO = 'no video (ffmpeg not installed)';

/** The name of the saved actions, verdicts and recordings, which opens the file. */
export function StepsJson() {
  return <EditorLink root="run" path="explore/steps.json">explore/steps.json</EditorLink>;
}

/** Why this attempt has no video to play, or undefined when it has one. `broken` is a file the browser cannot play. */
function videoGap({ status, no_video, video }: ExplorerAttempt, broken: boolean): { name: string; about: ReactNode } | undefined {
  if (no_video === 'ffmpeg not installed') return { name: NO_VIDEO, about: 'Playwright video needs ffmpeg \u00b7 the trace is still recorded' };
  if (status === 'running') return { name: 'video not ready', about: 'The video is available when the attempt ends' };
  if (video === null) return { name: 'video unavailable', about: 'No video was saved for this attempt' };
  if (video.bytes === null) return { name: 'video unavailable', about: `${video.path} is no longer in the run folder` };
  return broken ? { name: 'video unavailable', about: <>The browser cannot play <EditorLink root="run" path={video.path}>{video.path}</EditorLink></> } : undefined;
}

function GapRow({ name, about, dashed, testId }: { name: string; about: ReactNode; dashed?: boolean; testId: string }) {
  return (
    <li className={exploreFile} data-state={dashed === true ? 'open' : undefined} data-testid={testId}>
      <span className={exploreFileSize}>{name}</span>
      <span className={exploreAbout}>{about}</span>
      <span className={exploreFileSize}>{DASH}</span>
    </li>
  );
}

function RecordedFile({ file, about, testId }: { file: { path: string; bytes: number | null }; about: string; testId: string }) {
  return (
    <li className={exploreFile} data-testid={testId}>
      <span className={exploreFileName}><EditorLink root="run" path={file.path}>{file.path}</EditorLink></span>
      <span className={exploreAbout}>{about}</span>
      <span className={exploreFileSize}>{file.bytes === null ? 'missing' : byteSize(file.bytes)}</span>
    </li>
  );
}

function TraceRow({ attempt, trace, prefix }: ExplorerAttempt & { prefix: string }) {
  return trace === null ? null : <RecordedFile file={trace} about={`Playwright browser trace \u00b7 attempt ${attempt}`} testId={`${prefix}.trace-${attempt}`} />;
}

/** What the Recording card lists when the attempt has no video to play. */
export function NoVideo({ attempt, broken }: { attempt: ExplorerAttempt; broken: boolean }) {
  const gap = videoGap(attempt, broken);
  return (
    <ul className={exploreFiles}>
      {gap === undefined ? null : <GapRow {...gap} dashed testId="step-detail.explorer.recording.gap" />}
      <TraceRow {...attempt} prefix="step-detail.explorer.recording" />
    </ul>
  );
}

export function ExplorerFiles({ runId, explorer: { steps_file, attempts } }: { runId: string; explorer: ExplorerBody }) {
  const prefix = 'step-detail.explorer.file';
  return (
    <section className={explorePlain}>
      <SectionHeader title="Recorded files" variant="step"><p className={note}>{`runs/${runId}/explore/ \u00b7 read-only`}</p></SectionHeader>
      {steps_file === null && attempts.length === 0 ? (
        <Panel className={emptyBox}><p className={note} data-testid={`${prefix}.empty`}>No files recorded. The explorer did not start.</p></Panel>
      ) : (
        <Panel>
          <ul className={exploreFiles}>
            {steps_file === null ? null : <RecordedFile file={steps_file} about="Actions, verdicts and recordings index" testId={`${prefix}.steps`} />}
            {attempts.map((item) => {
              const gap = item.video === null ? videoGap(item, false) : undefined;
              return [
                <TraceRow key={`trace-${item.attempt}`} {...item} prefix={prefix} />,
                item.video !== null
                  ? <RecordedFile key={`video-${item.attempt}`} file={item.video} about={`Recorded browser session \u00b7 attempt ${item.attempt}`} testId={`${prefix}.video-${item.attempt}`} />
                  : gap === undefined ? null : <GapRow key={`video-${item.attempt}`} name={gap.name} about={gap.name === NO_VIDEO ? `No video was recorded \u00b7 attempt ${item.attempt}` : gap.about} testId={`${prefix}.video-${item.attempt}`} />,
              ];
            })}
          </ul>
        </Panel>
      )}
    </section>
  );
}
