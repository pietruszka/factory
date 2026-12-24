import { join } from 'node:path';

import { collectSecretValues, redactText } from '../redaction/redact.js';
import { openRunFolder } from './folder.js';
import { writeSecureFile } from './files.js';
import { assertSlug } from './path.js';

/** Attempt 1 keeps the step id. A later attempt adds `-<n>` so the earlier file stays. */
export function promptStem(stepId: string, attempt: number): string {
  return attempt === 1 ? stepId : `${stepId}-${attempt}`;
}

export interface SavePromptOptions {
  env: NodeJS.ProcessEnv;
  repo: string;
  ticket: string;
  runId: string;
  step: string;
  prompt: string;
  /** Extra exact values to redact besides the secret-named environment values. */
  extraSecrets?: readonly string[];
}

/**
 * Redacts the prompt (exact secret values, then token patterns) and only then writes it to
 * `runs/<runId>/prompts/<step>.md` (mode 0600). Returns the path.
 */
export function savePrompt(options: SavePromptOptions): string {
  const { env, repo, ticket, runId, step, prompt, extraSecrets } = options;
  assertSlug('step', step);
  const folder = openRunFolder(env, { repo, ticket });
  folder.require();
  const path = join(folder.run(runId).path, 'prompts', `${step}.md`);
  writeSecureFile(path, redactText(prompt, collectSecretValues(env, extraSecrets)));
  return path;
}
