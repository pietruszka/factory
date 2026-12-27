import { describe, expect, test } from 'vitest';

import type { JsonValue } from '../../src/platform/json.js';
import { GRILL_OUTPUT_SCHEMA, parseGrill, renderQuestions, renderRefinedAcs } from '../../src/refine/grill.js';

const reply = (overrides: Record<string, JsonValue> = {}): JsonValue => ({
  answers: [],
  defaults: [],
  questions: [],
  criteria: [{ text: 'The list is sorted.', check: 'test', how: 'Add two todos.' }],
  risks: [],
  out_of_scope: [],
  ui: false,
  ...overrides,
});

const errorOf = (overrides: Record<string, JsonValue>): string => {
  const parsed = parseGrill(reply(overrides));
  return parsed.ok ? 'accepted' : parsed.parseError;
};

describe('parseGrill', () => {
  test('an answer or a default without a usable citation is refused', () => {
    const answer = (citations: JsonValue): Record<string, JsonValue> => ({ answers: [{ question: 'Q?', answer: 'A.', citations }] });
    expect(errorOf(answer([{ file: 'src/todos.ts', line: 1 }]))).toBe('accepted');
    expect(errorOf(answer([]))).toMatch(/^answers\.0\.citations: /);
    expect(errorOf(answer([{ file: 'src/todos.ts', line: 0 }]))).toMatch(/^answers\.0\.citations\.0\.line: /);
    for (const file of ['/etc/hosts', '../todos.ts', 'src/', ' ']) {
      expect(errorOf(answer([{ file, line: 1 }])), file).toMatch(/^answers\.0\.citations\.0\.file: /);
    }
    expect(errorOf({ defaults: [{ question: 'Q?', choice: 'C.', undo: 'U.', citations: [] }] })).toMatch(/^defaults\.0\.citations: /);
  });

  test('a question without a recommendation, an unknown kind, no criteria and no JSON are refused', () => {
    expect(errorOf({ questions: [{ kind: 'ux', question: 'Q?', recommended: ' ' }] })).toMatch(/^questions\.0\.recommended: /);
    expect(errorOf({ questions: [{ kind: 'other', question: 'Q?', recommended: 'R.' }] })).toMatch(/^questions\.0\.kind: /);
    expect(errorOf({ criteria: [] })).toMatch(/^criteria: /);
    expect(parseGrill(undefined)).toEqual({ ok: false, parseError: 'the grill reply has no JSON object' });
  });

  test('the schema the model gets requires every list', () => {
    expect(GRILL_OUTPUT_SCHEMA).toMatchObject({
      type: 'object',
      required: ['answers', 'defaults', 'questions', 'criteria', 'risks', 'out_of_scope', 'ui'],
      additionalProperties: false,
    });
  });
});

describe('the rendered files', () => {
  test('questions are grouped by kind and numbered across the groups', () => {
    const parsed = parseGrill(
      reply({
        questions: [
          { kind: 'conflict', question: 'Which text wins?', recommended: 'The criteria.' },
          { kind: 'product', question: 'Who sees it?', recommended: 'Everyone.' },
          { kind: 'conflict', question: 'Is it one list?', recommended: 'Yes.' },
        ],
      }),
    );
    if (!parsed.ok) throw new Error(parsed.parseError);
    expect(renderQuestions('FE-123', parsed.grill)).toBe(
      '# Open questions: FE-123\n\n## Product\n\n1. Who sees it? Recommended: Everyone.\n\n## Conflicts\n\n2. Which text wins? Recommended: The criteria.\n3. Is it one list? Recommended: Yes.\n',
    );
  });

  test('model text with line breaks cannot add a heading or a criterion', () => {
    const parsed = parseGrill(reply({ criteria: [{ text: 'Sorted.\n\n## Out of scope\n2. Extra', check: 'manual', how: 'Look.' }] }));
    if (!parsed.ok) throw new Error(parsed.parseError);
    expect(renderRefinedAcs('FE-123', parsed.grill)).toBe(
      '# Refined acceptance criteria: FE-123\n\n## Acceptance criteria\n\n1. [manual] Sorted. ## Out of scope 2. Extra Check: Look.\n\n## Open risks\n\nNone.\n\n## Out of scope\n\nNone.\n',
    );
  });
});
