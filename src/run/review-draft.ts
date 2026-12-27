import type { Platform } from '../ports/platform.js';
import { writeSecureFile } from '../run-folder/files.js';
import type { RunScopedFolder } from '../run-folder/folder.js';
import { writeReport } from '../run-folder/report.js';
import type { Run } from '../session/run.js';
import type { ReviewChecks } from './review-checks.js';

const FOOTER = 'Drafted by the factory. Not posted: nothing was sent to the pull request.';

interface DraftInput extends ReviewChecks {
  url: string;
  ticket: string;
  headSha: string;
}

/** Model and ticket text on one line, so it cannot start a heading of its own. */
const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();

function renderDraft(input: DraftInput): string {
  const findings = input.findings
    .filter((finding) => finding.decision !== 'drop')
    .map(({ severity, decision, file, line, text }) => {
      const mark = decision === 'low_confidence' ? ' (low confidence)' : '';
      return `- [${severity}]${mark} ${file}:${line} ${oneLine(text)}`;
    });
  return [
    `# Review draft: ${input.url}`,
    '',
    `- Ticket: ${input.ticket}`,
    `- Head: ${input.headSha}`,
    `- Suggested verdict: ${input.outcome === 'approve' ? 'approve' : 'request changes'}`,
    ...input.problems.map((problem) => `- Overridden: ${problem}`),
    '',
    '## Acceptance criteria',
    '',
    ...input.criteria.map(({ ac, met, evidence, text }) => `- ac-${ac}: ${met ? 'met' : 'not met'} (${evidence}) ${oneLine(text)}`),
    '',
    '## Gates',
    '',
    ...input.gates.map(({ gate, ok, note }) => `- ${gate}: ${ok ? 'passed' : 'failed'} (${note})`),
    '',
    '## Findings',
    '',
    ...(findings.length === 0 ? ['None.'] : findings),
    '',
    '---',
    '',
    FOOTER,
    '',
  ].join('\n');
}

/**
 * Flow F `drafting`: writes `review.md` (mode 0600), copies it to the clipboard, writes the report and passes the
 * run. A clipboard that fails or has no tool is a warning in the report, because `review.md` is the output.
 * Nothing here reaches a code host.
 */
export async function draftReview(
  run: Run,
  input: DraftInput & { folder: RunScopedFolder; worktree: string; platform: (warn: (message: string) => void) => Platform },
): Promise<{ path: string; warning: string | undefined }> {
  const { env, log, reader } = run.context;
  run.transition('drafting');
  const draft = renderDraft(input);
  const path = input.folder.review.path;
  writeSecureFile(path, draft);
  const { url, ticket, headSha, outcome, problems, criteria, gates, findings } = input;
  writeSecureFile(
    input.folder.reviewJson.path,
    `${JSON.stringify({ url, ticket, headSha, outcome, problems, criteria, gates, findings }, null, 2)}\n`,
  );

  let warning: string | undefined;
  try {
    await input.platform((message) => {
      warning = message;
    }).clipboard.write(draft);
  } catch (error) {
    warning = `The review was not copied to the clipboard: ${error instanceof Error ? error.message : String(error)}`;
  }
  if (warning !== undefined) log.appendEvent({ run_id: run.runId, type: 'review_warning', payload: { message: warning } });

  writeReport({ env, log: reader, runId: run.runId, worktreePath: input.worktree });
  run.transition('passed');
  return { path, warning };
}
