import type { ConversationBody } from '../../hooks/use-conversation';
import type { DetailRun, DetailStep } from '../../hooks/use-run-detail';
import type { StepFiles } from '../../hooks/use-run-step';
import { useScreenshotCounts, type ScreenshotsBody, type useScreenshots } from '../../hooks/use-screenshots';
import { attemptsOf, byteSize } from '../../format';
import { ScreenshotGallery } from './screenshot-gallery';
import { ScreenshotViewer } from './screenshot-viewer';

/** The line at the end of the tab bar while this tab is open. */
export function screenshotsNote(body: ScreenshotsBody | null): string {
  if (body?.state === 'running') return `live \u00b7 ${body.shots.length} captured so far`;
  if (body === null || body.state === 'empty' || body.shots.length === 0) return 'no screenshots';
  const bytes = body.shots.reduce((sum, shot) => sum + shot.bytes, 0);
  return `${body.dir}/ \u00b7 ${body.shots.length} PNGs \u00b7 ${byteSize(bytes)} \u00b7 full-res`;
}

export function ScreenshotsTab({ run, row, files, screenshots, conversation, shot, onConversation, onOpen, onClose }: {
  run: DetailRun;
  row: DetailStep;
  files: StepFiles;
  screenshots: ReturnType<typeof useScreenshots>;
  conversation: ConversationBody | null;
  /** The file open in the viewer. */
  shot: string | null;
  onConversation: () => void;
  onOpen: (file: string) => void;
  onClose: () => void;
}) {
  const attempts = attemptsOf(run.steps, row.step);
  const siblings = useScreenshotCounts(run.run_id, row.step, attempts, String(row.attempt), true);
  const body = screenshots.data === undefined ? undefined : screenshots.data.screenshots;
  const chips = siblings.map((sibling) => sibling.attempt === row.attempt
    ? { attempt: row.attempt, count: body === undefined ? null : (body?.shots.length ?? 0) }
    : sibling);
  return (
    <>
      <ScreenshotGallery
        run={run}
        row={row}
        files={files}
        body={body}
        failed={screenshots.isError && screenshots.data === undefined}
        chips={chips}
        conversation={conversation}
        onConversation={onConversation}
        onOpen={onOpen}
      />
      {shot !== null && body != null ? (
        <ScreenshotViewer
          shots={body.shots}
          file={shot}
          attempt={String(row.attempt)}
          stem={body.stem}
          dir={body.dir}
          onClose={onClose}
          onMove={onOpen}
        />
      ) : null}
    </>
  );
}
