// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, expect, test, vi } from 'vitest';

import { ConversationView } from '../../ui/views/step-detail/conversation';
import type { ConversationLine } from '../../ui/views/step-detail/conversation-rows';
import { nextScroll, runningLabel, toolSpan } from '../../ui/views/step-detail/conversation-scroll';
import { useConversationScroll } from '../../ui/views/step-detail/use-conversation-scroll';
import { EMPTY_TOTALS, runDetailBody } from '../support/inspect-fixtures';
import { server } from '../support/msw';
import { openAt } from '../support/render-routes';
import { click } from '../support/click';
import { see, text } from '../support/text';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
});

const PROMPT = { kind: 'prompt', path: 'prompts/build.md', text: 'Fix the list.', at: '2026-12-18T00:00:00.000Z' };
const SYSTEM = { kind: 'stdout', line: '{"type":"system","subtype":"init","session_id":"ses_1"}', at: '2026-12-18T00:00:00.000Z' };
const ASSISTANT = { kind: 'stdout', line: '{"type":"assistant","message":{"content":[{"type":"text","text":"hello"}]}}', at: '2026-12-18T00:00:00.000Z' };
const TOOL = {
  kind: 'stdout',
  line: '{"type":"tool_call","subtype":"completed","call_id":"c1","tool_call":{"readToolCall":{"args":{"path":"a.ts"},"result":{"success":{"content":"file"}}}}}',
  at: '2026-12-18T00:00:00.000Z',
};
const RESULT = { kind: 'stdout', line: '{"type":"result","subtype":"success","is_error":false,"result":"PROBE_OK","session_id":"ses_1"}', at: '2026-12-18T00:00:00.000Z' };

function conversationBody(records: readonly ConversationLine[], empty: 'missing' | null = null, promptBytes: number | null = 12) {
  return {
    schema_version: 1,
    conversation: {
      stem: 'build',
      live: false,
      secrets: 0,
      empty_reason: empty,
      prompt_path: 'prompts/build.md',
      prompt_bytes: promptBytes,
      records,
    },
  };
}

function stub(conversation: ReturnType<typeof conversationBody>, exitReason: string | null = null, status = 'done'): void {
  const run = {
    ...runDetailBody().run,
    steps: [{
      step: 'build',
      attempt: 1,
      role: 'builder',
      model: null,
      purpose: null,
      exit_reason: exitReason,
      status,
      started_at: '2026-12-01T00:01:00.000Z',
      ended_at: status === 'running' ? null : '2026-12-01T00:02:00.000Z',
      usage: EMPTY_TOTALS,
    }],
  };
  server.use(
    http.get('/api/server', () => HttpResponse.json({
      schema_version: 1,
      server: { host: '127.0.0.1', port: 4317, factory_version: '0.1.0', db_schema_version: 1, poll_interval_ms: 1000 },
    })),
    http.get('/api/runs/:runId/steps/:step/:attempt/conversation', () => HttpResponse.json(conversation)),
    http.get('/api/runs/:runId/steps/:step/:attempt', () => HttpResponse.json({
      schema_version: 1,
      step: {
        prompt: 'Write the list view.',
        diff: null,
        plan: [],
        review: [],
        gaps: [],
        outputs: {
          state: 'stopped',
          run_status: 'passed',
          exit_reason: exitReason,
          next_command: 'factory resume FE-123',
          pending: [],
        },
      },
    })),
    http.get('/api/runs/:runId', () => HttpResponse.json({ schema_version: 1, run })),
  );
}

test('the Conversation tab counts system, assistant, tool and result, and expands a tool', async () => {
  stub(conversationBody([PROMPT, SYSTEM, ASSISTANT, TOOL, RESULT]));
  openAt('/runs/run-1/steps/build/1');

  expect(await see('step-detail.prompt.body')).toBe('Write the list view.');
  expect(screen.queryByTestId('step-detail.conversation.result')).toBeNull();
  expect(await see('step-detail.tabs.conversation.count')).toBe('4');

  click('step-detail.tabs.conversation');

  expect(await see('step-detail.conversation.filters.all')).toBe('all 4');
  expect(text('step-detail.conversation.filters.agent')).toBe('agent 1');
  expect(text('step-detail.conversation.filters.tools')).toBe('tools 1');
  expect(text('step-detail.conversation.filters.errors')).toBe('errors 0');
  expect(text('step-detail.conversation.secrets')).toBe('[REDACTED] secrets: 0');
  expect(text('step-detail.conversation.result')).toBe('RESULT · DONE');
  expect(text('step-detail.conversation.tool.readToolCall')).toBe('readToolCall');
  expect(screen.queryByTestId('step-detail.conversation.tool.readToolCall.result')).toBeNull();
  expect(screen.queryByRole('textbox')).toBeNull();

  click('step-detail.conversation.expand');

  expect(text('step-detail.conversation.tool.readToolCall.result')).toBe('file');
});

test('a tool with no output keeps the row and hides the chevron', async () => {
  const empty = {
    kind: 'stdout',
    line: '{"type":"tool_call","subtype":"completed","call_id":"c2","tool_call":{"shellToolCall":{"args":{"command":"true"},"result":{"success":{}}}}}',
    at: '2026-12-18T00:00:00.000Z',
  };
  stub(conversationBody([empty, TOOL]));
  openAt('/runs/run-1/steps/build/1?tab=conversation');

  const shell = await screen.findByTestId('step-detail.conversation.tool.shellToolCall');
  const read = screen.getByTestId('step-detail.conversation.tool.readToolCall');
  expect(shell.parentElement?.firstElementChild?.textContent).toBe('');
  expect(read.parentElement?.firstElementChild?.textContent).toBe('▸');

  click('step-detail.conversation.expand');

  expect(screen.queryByTestId('step-detail.conversation.tool.shellToolCall.result')).toBeNull();
  expect(text('step-detail.conversation.tool.readToolCall.result')).toBe('file');
});

test('a finished tool shows how long the call took', async () => {
  const started = {
    kind: 'stdout',
    line: '{"type":"tool_call","subtype":"started","call_id":"c1","tool_call":{"readToolCall":{"args":{"path":"a.ts"}}}}',
    at: '2026-12-18T00:00:00.000Z',
  };
  stub(conversationBody([started, { ...TOOL, at: '2026-12-18T00:00:00.200Z' }]));
  openAt('/runs/run-1/steps/build/1?tab=conversation');

  expect(await see('step-detail.conversation.tool.readToolCall.state')).toBe('ok · 0.2s');
  expect(toolSpan('2026-12-18T00:00:00.000Z', '2026-12-18T00:00:00.044Z')).toBe('44ms');
  expect(toolSpan('2026-12-18T00:00:00.000Z', '2026-12-18T00:00:06.100Z')).toBe('6.1s');
  expect(toolSpan('2026-12-18T00:00:00.000Z', '2026-12-18T00:00:00.000Z')).toBeNull();
});

test('a missing log points at the prompt and returns to Overview', async () => {
  stub(conversationBody([], 'missing', 12));
  const router = openAt('/runs/run-1/steps/build/1');
  await see('step-detail.prompt.body');
  expect(screen.queryByTestId('step-detail.tabs.conversation.count')).toBeNull();
  click('step-detail.tabs.conversation');

  expect(router.state.location.search).toBe('?tab=conversation');
  expect(await see('step-detail.conversation.empty')).toBe('No conversation log recorded for this step');
  expect(screen.queryByTestId('step-detail.tabs.conversation.count')).toBeNull();
  expect(text('step-detail.conversation.empty.prompt')).toBe('prompts/build.md · 12 B → Overview');

  click('step-detail.conversation.empty.prompt');

  expect(router.state.location.search).toBe('');
  expect(text('step-detail.prompt.body')).toBe('Write the list view.');
});

test('a timeout with no result event shows the stopped banner', async () => {
  stub(conversationBody([ASSISTANT]), 'timeout');
  openAt('/runs/run-1/steps/build/1');
  await see('step-detail.prompt.body');
  click('step-detail.tabs.conversation');

  expect(await see('step-detail.conversation.stopped')).toBe('STOPPED · END OF CAPTURED STREAM');
  expect(screen.getByTestId('step-detail.conversation.stopped').getAttribute('data-variant')).toBe('warn');
  expect(text('step-detail.conversation.stop-reason')).toBe('timeout');
  expect(text('step-detail.conversation.stop-log')).toBe('kept up to the stop · no result event');
});

test('?tab=conversation opens the log and any other value stays on Overview', async () => {
  stub(conversationBody([PROMPT, SYSTEM, ASSISTANT, TOOL, RESULT]));
  openAt('/runs/run-1/steps/build/1?tab=conversation');

  expect(await see('step-detail.conversation.filters.all')).toBe('all 4');

  cleanup();
  openAt('/runs/run-1/steps/build/1?tab=nope');

  expect(await see('step-detail.prompt.body')).toBe('Write the list view.');
  expect(screen.queryByTestId('step-detail.conversation.filters.all')).toBeNull();
});

test('nextScroll pins, unpins and counts appends, and a paused view shows the jump label', () => {
  expect(nextScroll({ pinned: true, pending: 0 }, 'unpin')).toEqual({ pinned: false, pending: 0 });
  expect(nextScroll(nextScroll({ pinned: false, pending: 0 }, 'append'), 'append')).toEqual({ pinned: false, pending: 2 });
  expect(nextScroll({ pinned: false, pending: 2 }, 'pin')).toEqual({ pinned: true, pending: 0 });
  expect(runningLabel(0, 4000)).toBe('running · 4s');

  render(
    <ConversationView
      body={{ secrets: 0, empty_reason: null, prompt_path: 'prompts/build.md', prompt_bytes: 12, records: [PROMPT, SYSTEM, ASSISTANT, TOOL, RESULT] }}
      loading={false}
      running={false}
      exitReason={null}
      runStatus="passed"
      nextCommand={null}
      onOverview={() => undefined}
      scroll={{ pinned: false, pending: 3 }}
      onScroll={() => undefined}
    />,
  );

  expect(text('step-detail.conversation.jump')).toBe('↓ Jump to latest · 3 new events');
});

test('thirteen rows offer 5 more events and the click shows the hidden row', async () => {
  const records = Array.from({ length: 13 }, (_, index) => ({
    kind: 'stdout',
    line: `{"type":"assistant","message":{"content":[{"type":"text","text":"row-${index}"}]}}`,
    at: '2026-12-18T00:00:00.000Z',
  }));
  stub(conversationBody(records));
  openAt('/runs/run-1/steps/build/1');
  await see('step-detail.prompt.body');
  click('step-detail.tabs.conversation');

  expect(await see('step-detail.conversation.more')).toBe('5 more events');
  expect(screen.queryByText('row-6')).toBeNull();

  click('step-detail.conversation.more');

  expect(screen.queryByTestId('step-detail.conversation.more')).toBeNull();
  expect(screen.getByText('row-6').textContent).toBe('row-6');
});

const PATCH = [
  '--- a/src/list.ts',
  '+++ b/src/list.ts',
  '@@ -12,7 +12,14 @@ export function useFilterParam()',
  ' keep',
  '-old',
  '+new',
  '+also',
  ' tail',
  '',
].join('\n');

function spanByText(container: HTMLElement, value: string): HTMLSpanElement | undefined {
  return Array.from(container.querySelectorAll('span')).find((node) => node.textContent === value);
}

test('an expanded DIFF tool result keeps the patch text and colours added, removed and hunk lines', async () => {
  const edit = {
    kind: 'stdout',
    line: JSON.stringify({
      type: 'tool_call',
      subtype: 'completed',
      call_id: 'c3',
      tool_call: {
        editToolCall: {
          args: { path: 'src/list.ts' },
          result: { success: { diff: PATCH } },
        },
      },
    }),
    at: '2026-12-18T00:00:00.000Z',
  };
  stub(conversationBody([edit]));
  openAt('/runs/run_0001/steps/build/1?tab=conversation');

  expect(await see('step-detail.conversation.tool.editToolCall')).toBe('editToolCall');
  click('step-detail.conversation.expand');

  const result = screen.getByTestId('step-detail.conversation.tool.editToolCall.result');
  expect(result.textContent).toBe(PATCH);
  const removed = spanByText(result, '-old\n');
  const added = spanByText(result, '+new\n+also\n');
  const hunk = spanByText(result, '@@ -12,7 +12,14 @@ export function useFilterParam()');
  expect(removed?.className).not.toBe(added?.className);
  expect(removed?.className).not.toBe(hunk?.className);
  expect(added?.className).not.toBe(hunk?.className);
});

test('generic tool content and unparsed error lines stay plain text', async () => {
  const raw = { kind: 'stdout', line: 'not-json <raw>', at: '2026-12-18T00:00:00.000Z' };
  stub(conversationBody([TOOL, raw]));
  openAt('/runs/run_0001/steps/build/1?tab=conversation');

  expect(await see('step-detail.conversation.tool.readToolCall')).toBe('readToolCall');
  click('step-detail.conversation.expand');

  const result = screen.getByTestId('step-detail.conversation.tool.readToolCall.result');
  expect(result.textContent).toBe('file');
  expect(result.querySelector('span')).toBeNull();

  click('step-detail.conversation.filters.errors');

  const error = screen.getByText('not-json <raw>');
  expect(error.textContent).toBe('not-json <raw>');
  expect(error.querySelector('span')).toBeNull();
});

test('the stream opens on the Conversation tab only and closes when the tab is left', async () => {
  const opened: string[] = [];
  let closed = 0;
  vi.stubGlobal('EventSource', class {
    constructor(url: URL) {
      opened.push(url.pathname);
    }
    addEventListener(): void {}
    close(): void {
      closed += 1;
    }
  });
  const body = conversationBody([PROMPT, ASSISTANT]);
  stub({ ...body, conversation: { ...body.conversation, live: true } });
  openAt('/runs/run-1/steps/build/1');
  expect(await see('step-detail.tabs.conversation.count')).toBe('1');
  expect(opened).toEqual([]);

  click('step-detail.tabs.conversation');
  await waitFor(() => expect(opened).toEqual(['/api/runs/run-1/steps/build/1/conversation/stream']));
  expect(closed).toBe(0);

  click('step-detail.tabs.overview');
  await waitFor(() => expect(closed).toBe(1));
  expect(opened).toHaveLength(1);
});

/** Stands in for the browser's `EventSource`. Like the server, a test sends the whole log on every open. */
function fakeStream() {
  const sources: EventTarget[] = [];
  // jsdom has no scrollIntoView, and a pinned running log calls it.
  Element.prototype.scrollIntoView = () => undefined;
  vi.stubGlobal('EventSource', class extends EventTarget {
    constructor() {
      super();
      sources.push(this);
    }
    close(): void {}
  });
  return {
    opened: () => sources.length,
    open: () => act(() => { sources.at(-1)?.dispatchEvent(new Event('open')); }),
    send: (...records: readonly ConversationLine[]) => act(() => {
      for (const record of records) sources.at(-1)?.dispatchEvent(new MessageEvent('record', { data: JSON.stringify(record) }));
    }),
    done: () => act(() => { sources.at(-1)?.dispatchEvent(new MessageEvent('done', { data: '{"reason":"complete"}' })); }),
  };
}

const said = (words: string): ConversationLine => ({ ...ASSISTANT, line: ASSISTANT.line.replace('hello', words) });

test('a line on the stream shows in the log, and leaving the tab, a reconnect or the end of the step keeps it', async () => {
  const stream = fakeStream();
  const body = conversationBody([PROMPT, ASSISTANT]);
  stub({ ...body, conversation: { ...body.conversation, live: true } }, null, 'running');
  openAt('/runs/run-1/steps/build/1?tab=conversation');
  await waitFor(() => expect(stream.opened()).toBe(1));
  stream.open();

  stream.send(PROMPT, ASSISTANT, said('key [REDACTED]'));
  expect(await screen.findByText('key [REDACTED]')).toBeTruthy();
  expect(text('step-detail.conversation.count')).toBe('2 events so far');
  expect(text('step-detail.conversation.filters.all')).toBe('all 2');
  expect(text('step-detail.tabs.conversation.count')).toBe('2');
  expect(text('step-detail.conversation.secrets')).toBe('[REDACTED] secrets: 1');

  // The server starts from the first line again.
  stream.open();
  stream.send(PROMPT, ASSISTANT, said('key [REDACTED]'), said('after the reconnect'));
  expect(await screen.findByText('after the reconnect')).toBeTruthy();
  expect(text('step-detail.tabs.conversation.count')).toBe('3');

  // The file as it is now. The test holds back the stream of the second visit.
  const grown = conversationBody([PROMPT, ASSISTANT, said('key [REDACTED]'), said('after the reconnect')]);
  stub({ ...grown, conversation: { ...grown.conversation, live: true } }, null, 'running');
  click('step-detail.tabs.overview');
  expect(text('step-detail.tabs.conversation.count')).toBe('3');
  click('step-detail.tabs.conversation');
  await waitFor(() => expect(stream.opened()).toBe(2));
  stream.open();
  stream.send(PROMPT);
  expect(text('step-detail.tabs.conversation.count')).toBe('3');
  expect(screen.getByText('after the reconnect')).toBeTruthy();

  stream.send(ASSISTANT, said('key [REDACTED]'), said('after the reconnect'), RESULT);
  stream.done();
  expect(await see('step-detail.conversation.result')).toBe('RESULT · DONE');
  expect(text('step-detail.tabs.conversation.count')).toBe('4');
});

test('a paused log that grows past the fold keeps its rows and adds the new one below', () => {
  const log = (count: number, pending: number) => (
    <ConversationView
      body={{ secrets: 0, empty_reason: null, prompt_path: 'prompts/build.md', prompt_bytes: 12, records: Array.from({ length: count }, (_, index) => said(`row-${index}`)) }}
      loading={false}
      running
      exitReason={null}
      runStatus="building"
      nextCommand={null}
      onOverview={() => undefined}
      scroll={{ pinned: false, pending }}
      onScroll={() => undefined}
    />
  );
  const view = render(log(12, 0));
  expect(screen.queryByTestId('step-detail.conversation.more')).toBeNull();

  view.rerender(log(13, 1));
  expect(screen.queryByTestId('step-detail.conversation.more')).toBeNull();
  expect(screen.getByText('row-12')).toBeTruthy();

  view.rerender(log(20, 0));
  expect(text('step-detail.conversation.more')).toBe('12 more events');
  view.rerender(log(21, 1));
  expect(text('step-detail.conversation.more')).toBe('12 more events');
  expect(screen.getByText('row-16')).toBeTruthy();
  expect(screen.getByText('row-20')).toBeTruthy();
});

test('a log that did not exist when the page loaded shows once its first line arrives', async () => {
  const stream = fakeStream();
  const body = conversationBody([], 'missing');
  stub({ ...body, conversation: { ...body.conversation, live: true } }, null, 'running');
  openAt('/runs/run-1/steps/build/1?tab=conversation');
  expect(await see('step-detail.conversation.empty')).toBe('No conversation log recorded for this step');
  await waitFor(() => expect(stream.opened()).toBe(1));

  stream.send(ASSISTANT);

  expect(await see('step-detail.tabs.conversation.count')).toBe('1');
  expect(screen.queryByTestId('step-detail.conversation.empty')).toBeNull();
});

test('a running log attaches one scroll listener, pauses when the reader scrolls up and resumes on jump', () => {
  const attached = vi.spyOn(window, 'addEventListener');
  const detached = vi.spyOn(window, 'removeEventListener');
  const scrolls = (spy: { mock: { calls: readonly (readonly unknown[])[] } }) => spy.mock.calls.filter(([type]) => type === 'scroll').length;
  const tail = vi.fn();
  // jsdom has no layout, so the end of the log is placed by hand.
  let bottom = window.innerHeight;
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, bottom, 0, 0));
  Element.prototype.scrollIntoView = tail;

  function Log({ records }: { records: ConversationLine[] }) {
    const [scroll, setScroll] = useConversationScroll(records.length);
    return (
      <ConversationView
        body={{ secrets: 0, empty_reason: null, prompt_path: 'prompts/build.md', prompt_bytes: 12, records }}
        loading={false}
        running
        exitReason={null}
        runStatus="building"
        nextCommand={null}
        onOverview={() => undefined}
        scroll={scroll}
        onScroll={setScroll}
      />
    );
  }

  try {
    const view = render(<Log records={[PROMPT, SYSTEM]} />);
    expect(scrolls(attached)).toBe(1);
    const before = tail.mock.calls.length;

    view.rerender(<Log records={[PROMPT, SYSTEM, ASSISTANT]} />);
    expect(scrolls(attached)).toBe(1);
    expect(scrolls(detached)).toBe(0);
    expect(tail.mock.calls.length).toBeGreaterThan(before);

    fireEvent.scroll(window);
    expect(screen.queryByTestId('step-detail.conversation.paused')).toBeNull();

    bottom = window.innerHeight + 121;
    fireEvent.scroll(window);
    expect(text('step-detail.conversation.paused')).toBe('auto-scroll paused');
    const paused = tail.mock.calls.length;

    view.rerender(<Log records={[PROMPT, SYSTEM, ASSISTANT, TOOL]} />);
    expect(tail.mock.calls.length).toBe(paused);
    expect(text('step-detail.conversation.jump')).toBe('↓ Jump to latest · 1 new events');

    click('step-detail.conversation.jump');
    expect(screen.queryByTestId('step-detail.conversation.paused')).toBeNull();
    expect(tail.mock.calls.length).toBe(paused + 1);
  } finally {
    vi.restoreAllMocks();
  }
});
