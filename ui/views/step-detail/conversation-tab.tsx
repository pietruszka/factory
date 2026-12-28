import type { useConversation } from '../../hooks/use-conversation';
import type { DetailRun, DetailStep } from '../../hooks/use-run-detail';
import type { StepFiles } from '../../hooks/use-run-step';
import { ConversationView } from './conversation';
import { conversationEventCount } from './conversation-rows';
import type { ScrollState } from './conversation-scroll';

type Conversation = ReturnType<typeof useConversation>;

/** The count on the tab button. Null until the log has loaded, and when there is no log. */
export function conversationCount(conversation: Conversation): number | null {
  const body = conversation.query.data?.conversation ?? null;
  return body === null || body.empty_reason !== null ? null : conversationEventCount(conversation.records);
}

/** The line at the end of the tab bar while this tab is open. */
export function conversationNote(conversation: Conversation, runId: string): string | null {
  const body = conversation.query.data?.conversation ?? null;
  if (body === null) return null;
  return body.empty_reason !== null ? 'no conversation log' : `runs/${runId}/conversations/${body.stem}.ndjson`;
}

export function ConversationTab({ run, row, files, conversation, scroll, onScroll, onOverview }: {
  run: DetailRun;
  row: DetailStep;
  files: StepFiles;
  conversation: Conversation;
  scroll: ScrollState;
  onScroll: (next: ScrollState) => void;
  onOverview: () => void;
}) {
  return (
    <ConversationView
      body={conversation.query.data?.conversation ?? null}
      loading={conversation.query.data === undefined}
      running={row.status === 'running'}
      exitReason={files.outputs.exit_reason ?? row.exit_reason}
      runStatus={run.status}
      nextCommand={files.outputs.next_command}
      onOverview={onOverview}
      scroll={scroll}
      onScroll={onScroll}
    />
  );
}
