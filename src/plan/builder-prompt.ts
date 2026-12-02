interface BuilderPromptOptions {
  planPath: string;
  packPath: string;
  allowedPaths: readonly string[];
  denyPaths: readonly string[];
}

/** The builder's one prompt. The plan file is the run-folder `plan.md`, outside the worktree. */
export function builderPrompt({ planPath, packPath, allowedPaths, denyPaths }: BuilderPromptOptions): string {
  return [
    `Read the approved plan at ${planPath}. It is outside the worktree.`,
    `Read the context pack at ${packPath}.`,
    `Allowed paths: ${allowedPaths.join(', ')}.`,
    `Denied paths: ${denyPaths.length === 0 ? 'none' : denyPaths.join(', ')}.`,
    'Change only allowed paths, write no plan.md in the worktree.',
  ].join('\n');
}
