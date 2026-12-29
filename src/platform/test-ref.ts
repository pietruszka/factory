/** A plan's reference to one test, `<file>::<name>`. */
export const TEST_REF = /^[^:\n]+::[^:\n]+$/;

/**
 * Split at the first `::`, because a test title in a report can hold more colons.
 * Without a separator the whole text is the file and the name is empty.
 */
export function parseTestRef(ref: string): { file: string; name: string } {
  const at = ref.indexOf('::');
  return at < 0 ? { file: ref, name: '' } : { file: ref.slice(0, at), name: ref.slice(at + 2) };
}

export function formatTestRef(file: string, name: string): string {
  return `${file}::${name}`;
}
