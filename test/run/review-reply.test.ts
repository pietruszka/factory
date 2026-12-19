import { describe, expect, test } from 'vitest';

import { parseCursorAgentStepResult } from '../../src/adapters/cursor-agent.js';
import { judgeReviewReply } from '../../src/run/reviewing.js';
import { toRuntimeStepResult } from '../../src/worker-runtime/map-result.js';
import type { StepResult } from '../../src/worker-runtime/types.js';

const PROSE = "I'll review the approved plan and the diff against the acceptance criteria, without changing any files.";
const VERDICT = '{"verdict":"approve","criteria":[{"ac":1,"status":"met"}],"findings":[]}';
const NOT_JSON = 'the review reply was not valid JSON';
const NOT_VERDICT = 'the review reply does not match the verdict schema';

function stream(finalText: string): string {
  const lines = [
    { type: 'system', subtype: 'init' },
    { type: 'assistant', message: { content: [{ type: 'text', text: PROSE }] } },
    { type: 'tool_call', subtype: 'started', call_id: 'c1', tool_call: { readToolCall: { args: {} } } },
    {
      type: 'tool_call',
      subtype: 'completed',
      call_id: 'c1',
      tool_call: { readToolCall: { result: { success: { content: 'file' } } } },
    },
    { type: 'assistant', message: { content: [{ type: 'text', text: finalText }] } },
    {
      type: 'result',
      subtype: 'success',
      is_error: false,
      result: PROSE + finalText,
      session_id: 'ses_1',
      usage: { inputTokens: 3, outputTokens: 1 },
    },
  ];
  return lines.map((line) => JSON.stringify(line)).join('\n') + '\n';
}

function judgedFrom(finalText: string): { text: string; status: string; judged: StepResult } {
  const parsed = parseCursorAgentStepResult({
    stdout: stream(finalText),
    stderr: '',
    exitCode: 0,
    timedOut: false,
    cliVersion: 'v',
  });
  return {
    text: parsed.text,
    status: parsed.status,
    judged: judgeReviewReply(toRuntimeStepResult(parsed, { durationMs: 0, processes: [] })),
  };
}

describe('review reply from cursor-agent stream-json', () => {
  test('concatenated prose plus a JSON verdict stays ok', () => {
    const { text, status, judged } = judgedFrom(VERDICT);

    expect(status).toBe('ok');
    expect(text).toBe(PROSE + VERDICT);
    expect(judged.exitReason).toBe('ok');
    expect(judged.parseError).toBeUndefined();
  });

  test('a fenced json verdict stays ok', () => {
    const fenced = '```json\n' + VERDICT + '\n```';
    const { judged } = judgedFrom(fenced);

    expect(judged.exitReason).toBe('ok');
    expect(judged.parseError).toBeUndefined();
  });

  test('prose with no JSON object is malformed', () => {
    const { judged } = judgedFrom('Looks fine to me.');

    expect(judged.exitReason).toBe('malformed');
    expect(judged.parseError).toBe(NOT_JSON);
  });

  test('a verdict missing required fields is malformed', () => {
    const { judged } = judgedFrom('{"verdict":"approve"}');

    expect(judged.exitReason).toBe('malformed');
    expect(judged.parseError).toBe(NOT_VERDICT);
  });

  test('a verdict with an invalid enum is malformed', () => {
    const { judged } = judgedFrom('{"verdict":"yes","criteria":[],"findings":[]}');

    expect(judged.exitReason).toBe('malformed');
    expect(judged.parseError).toBe(NOT_VERDICT);
  });

  test('a verdict with an extra key is malformed', () => {
    const { judged } = judgedFrom(
      '{"verdict":"approve","criteria":[{"ac":1,"status":"met"}],"findings":[],"note":"x"}',
    );

    expect(judged.exitReason).toBe('malformed');
    expect(judged.parseError).toBe(NOT_VERDICT);
  });

  test('a reply that already has parsed uses that value', () => {
    const result: StepResult = {
      exitReason: 'ok',
      rawText: 'not json',
      parsed: { verdict: 'approve', criteria: [{ ac: 1, status: 'met' }], findings: [] },
      durationMs: 0,
      processes: [],
    };

    const judged = judgeReviewReply(result);

    expect(judged.exitReason).toBe('ok');
    expect(judged.parseError).toBeUndefined();
  });
});
