import { FactoryError, refused } from '../platform/errors.js';
import { isJsonRecord, jsonFinite, jsonText, type JsonValue } from '../platform/json.js';
import { runCommand, type RunCommand } from './run-command.js';
import type { Ticket, TicketSource } from './ticket-source.js';

const FIELDS = 'key,summary,status,description,labels,issuelinks';
const NOT_STARTED = 127;

function nodeText(node: JsonValue): string {
  if (!isJsonRecord(node)) {
    return '';
  }
  const children = Array.isArray(node.content) ? node.content : [];
  const inline = () => children.map(nodeText).join('');
  switch (node.type) {
    case 'text':
      return jsonText.safeParse(node.text).data ?? '';
    case 'hardBreak':
      return '\n';
    case 'heading': {
      const level = isJsonRecord(node.attrs) ? node.attrs.level : undefined;
      const parsedLevel = jsonFinite.safeParse(level);
      const k = parsedLevel.success && parsedLevel.data >= 1 && parsedLevel.data <= 6 ? parsedLevel.data : 1;
      return `${'#'.repeat(k)} ${inline()}`;
    }
    case 'bulletList':
      return children.map((child) => `* ${nodeText(child)}`).join('\n');
    case 'doc':
      return children.map(nodeText).filter((block) => block !== '').join('\n\n');
    // shortcut: unknown ADF nodes contribute child text only; upgrade when a live ticket uses a node this drops.
    default:
      return inline();
  }
}

/** URLs that carry no text of their own (smart links, link marks), which `nodeText` drops. */
function nodeUrls(node: JsonValue): string[] {
  if (!isJsonRecord(node)) return [];
  const marks = Array.isArray(node.marks) ? node.marks : [];
  const own = [node, ...marks].flatMap((item) => {
    const attrs = isJsonRecord(item) && isJsonRecord(item.attrs) ? item.attrs : {};
    const url = jsonText.safeParse(attrs.url ?? attrs.href);
    return url.success ? [url.data] : [];
  });
  return [...own, ...(Array.isArray(node.content) ? node.content.flatMap(nodeUrls) : [])];
}

function acceptanceCriteriaOf(description: string): string {
  const lines = description.split('\n');
  const start = lines.findIndex((line) => /^#{1,6} Acceptance criteria$/.test(line));
  if (start === -1) {
    return '';
  }
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^#{1,6} /.test(line));
  return (end === -1 ? rest : rest.slice(0, end)).join('\n').replace(/^\n+|\n+$/g, '');
}

/** Maps acli's view JSON onto a Ticket. Throws on any shape it does not accept. */
function mapTicket(key: string, stdout: string): Ticket {
  const root: unknown = JSON.parse(stdout);
  if (!isJsonRecord(root) || !isJsonRecord(root.fields)) {
    throw new Error('shape');
  }
  const rootKey = jsonText.safeParse(root.key);
  if (rootKey.success && rootKey.data !== key) {
    throw new Error('shape');
  }
  const { summary, status, description, labels, issuelinks } = root.fields;
  const statusName = isJsonRecord(status) ? status.name : status;
  const summaryText = jsonText.safeParse(summary);
  const statusText = jsonText.safeParse(statusName);
  if (!summaryText.success || !statusText.success || statusText.data === '') {
    throw new Error('shape');
  }
  const descriptionText = jsonText.safeParse(description);
  if (description !== null && description !== undefined && !descriptionText.success && !isJsonRecord(description)) {
    throw new Error('shape');
  }
  const text = descriptionText.success ? descriptionText.data : description === null || description === undefined ? '' : nodeText(description);
  if (labels !== null && labels !== undefined && !(Array.isArray(labels) && labels.every((l): l is string => jsonText.safeParse(l).success))) {
    throw new Error('shape');
  }
  if (issuelinks !== null && issuelinks !== undefined && !Array.isArray(issuelinks)) {
    throw new Error('shape');
  }
  const issueKeys = issuelinks?.flatMap((link) => {
    const linkedKeys: string[] = [];
    for (const issue of [isJsonRecord(link) ? link.outwardIssue : undefined, isJsonRecord(link) ? link.inwardIssue : undefined]) {
      const linked = jsonText.safeParse(isJsonRecord(issue) ? issue.key : undefined);
      if (linked.success) linkedKeys.push(linked.data);
    }
    return linkedKeys;
  });
  const urls = isJsonRecord(description) ? nodeUrls(description) : [];
  const links = urls.length === 0 ? issueKeys : [...(issueKeys ?? []), ...new Set(urls)];
  const ticket: Ticket = {
    key,
    summary: summaryText.data,
    description: text,
    acceptanceCriteria: acceptanceCriteriaOf(text),
    status: statusText.data,
  };
  if (labels) ticket.labels = labels;
  if (links) ticket.links = links;
  return ticket;
}

function notInstalled(): FactoryError {
  return refused({
    code: 'ticket_source_missing',
    message: 'acli is not installed, so factory cannot read the ticket.',
    where: 'acli',
    next: 'Install acli, then run factory plan again.',
  });
}

/** Read-only Jira source: `acli jira auth status`, then `acli jira workitem view`. Never logs in, never writes. */
export function createAcliTicketSource(options: { run?: RunCommand } = {}): TicketSource {
  const run = options.run ?? runCommand;
  return {
    fetchTicket: async (key) => {
      const retry = `factory plan ${key}`;
      const auth = await run('acli', ['jira', 'auth', 'status']);
      if (auth.exitCode === NOT_STARTED) {
        throw notInstalled();
      }
      if (auth.exitCode !== 0) {
        throw refused({
          code: 'ticket_source_unauthenticated',
          message: `acli is not signed in to Jira, so factory cannot read ${key}.`,
          where: 'acli',
          next: 'Run `acli jira auth login` yourself, then run factory plan again.',
        });
      }
      // shortcut: a started acli that exits 127 is reported as not installed; upgrade if a live read shows that.
      const view = await run('acli', ['jira', 'workitem', 'view', key, '--json', '--fields', FIELDS]);
      if (view.exitCode === NOT_STARTED) {
        throw notInstalled();
      }
      if (view.exitCode !== 0) {
        throw new FactoryError({
          code: 'ticket_not_found',
          message: `Could not read ${key}. Check the key and your access.`,
          where: 'ticket',
          next: `Check the key and your access, then run \`${retry}\` again.`,
          nextCommand: retry,
          exitCode: 2,
        });
      }
      try {
        // shortcut: stdout must be a single JSON value; upgrade when a live read shows a banner.
        return mapTicket(key, view.stdout);
      } catch {
        throw new FactoryError({
          code: 'ticket_unreadable',
          message: `The ticket ${key} could not be read from the acli response.`,
          where: 'ticket',
          next: `Check that acli can show ${key}, then run \`${retry}\` again.`,
          nextCommand: retry,
          exitCode: 2,
        });
      }
    },
  };
}
