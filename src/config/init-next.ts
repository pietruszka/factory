export const FACTORY_INIT_COMMAND = 'factory init';

/** FAC-70's router sets `route_refused` `next` to this string when `risk_tiers` is empty or missing. */
export const ROUTE_REFUSED_RISK_TIERS_NEXT =
  'Run `factory init` from the work-repo checkout to write starter risk_tiers.';

export const MODEL_MISSING_NEXT =
  'Run `factory init` from the work-repo checkout to add the starter models section. See docs/reference/factory-config.md.';

export const MISSING_ROLE_NEXT =
  'Run `factory init` from the work-repo checkout to add the missing models section.';

export function configMissingNext(configPath: string): string {
  return `Run \`factory init\` from the work-repo checkout to write ${configPath}.`;
}

export function repoConfigMissingNext(repoFile: string): string {
  return `Run \`factory init\` from the work-repo checkout to write ${repoFile}.`;
}
