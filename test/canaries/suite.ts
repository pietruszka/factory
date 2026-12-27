/** A known-bad fixture that one gate must catch. `run` resolves true when the gate caught it. */
export interface Canary {
  name: string;
  run: () => Promise<boolean>;
}

/** Runs every canary, prints caught or missed for each and the catch rate, and throws when any was missed. */
export async function runCanaries(canaries: readonly Canary[], print: (line: string) => void): Promise<void> {
  const missed: string[] = [];
  for (const { name, run } of canaries) {
    const caught = await run();
    if (!caught) missed.push(name);
    print(`canary ${name}: ${caught ? 'caught' : 'missed'}`);
  }
  print(`canary catch rate ${canaries.length - missed.length}/${canaries.length}`);
  if (missed.length > 0) {
    throw new Error(`canary missed: ${missed.join(', ')}`);
  }
}
