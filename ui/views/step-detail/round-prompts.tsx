import { EditorLink } from '../../components/editor-link';
import { EmptyPanel } from '../../components/empty-state';
import { Panel } from '../../components/panel';
import type { ConversationBody } from '../../hooks/use-conversation';
import { linesLabel } from './conversation-rows';
import { codeWell, convSecrets, convStack, convTrack, promptHead, promptLabel, promptMeta, roundPrompt } from './step-detail.css';

/** The prompt of each model call of one explorer attempt. `body` is null until it has loaded. */
export function RoundPrompts({ body }: { body: ConversationBody | null }) {
  if (body === null) return null;
  const prompts = body.records.filter((record) => record.kind === 'prompt');
  if (prompts.length === 0) {
    return <EmptyPanel title="No round prompts saved" why="The explorer made no model call in this attempt, or the prompts are not in the run folder." testId="step-detail.explorer.prompts.empty" />;
  }
  return (
    <div className={convStack}>
      <p className={convSecrets}>{`[REDACTED] secrets: ${body.secrets}`}</p>
      <Panel pad="conv">
        <div className={convTrack}>
          {prompts.map((prompt, index) => (
            <section key={prompt.path} className={roundPrompt} data-testid={`step-detail.explorer.prompt.${index + 1}`}>
              <div className={promptHead}>
                <span className={promptLabel}>{`ROUND ${index + 1}`}</span>
                <span className={promptMeta}><EditorLink root="run" path={prompt.path}>{prompt.path}</EditorLink>{` · ${linesLabel(prompt.text)}`}</span>
              </div>
              <pre className={codeWell}>{prompt.text}</pre>
            </section>
          ))}
        </div>
      </Panel>
    </div>
  );
}
