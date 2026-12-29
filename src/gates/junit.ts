import { XMLParser } from 'fast-xml-parser';

import { formatTestRef } from '../platform/test-ref.js';

export type JunitStatus = 'passed' | 'failed' | 'skipped' | 'error';

export interface JunitCase {
  /** testcase file attribute, else the enclosing testsuite file attribute, else null. */
  file: string | null;
  /** testcase classname, or null. */
  classname: string | null;
  /** testcase name attribute. */
  name: string;
  /** testsuite name attributes, outer to inner. */
  suites: readonly string[];
  status: JunitStatus;
}

interface TagAttrs {
  file?: string;
  classname?: string;
  name?: string;
}

interface OrderedNode {
  ':@'?: TagAttrs;
}

type NodeBody = OrderedNode[] | TagAttrs;

function decodeAttr(value: string): string {
  return value.replace(/&(#x[0-9a-fA-F]+|#\d+|[A-Za-z]+);/g, (all, body: string) => {
    if (body.startsWith('#x') || body.startsWith('#')) {
      const code = body.startsWith('#x') ? Number.parseInt(body.slice(2), 16) : Number.parseInt(body.slice(1), 10);
      if (!Number.isInteger(code) || code < 0 || code > 0x10ffff) return all;
      return String.fromCodePoint(code);
    }
    if (body === 'amp') return '&';
    if (body === 'lt') return '<';
    if (body === 'gt') return '>';
    if (body === 'quot') return '"';
    if (body === 'apos') return "'";
    return all;
  });
}

function entries(node: OrderedNode): Array<[string, NodeBody]> {
  // SAFETY: preserveOrder stores each child tag as an array under its local name, and string attributes under ':@'.
  return Object.entries(node as { [key: string]: NodeBody });
}

function attr(attrs: TagAttrs | undefined, key: 'file' | 'classname' | 'name'): string | undefined {
  const value = attrs?.[key];
  return value === undefined ? undefined : decodeAttr(value);
}

function fileOf(attrs: TagAttrs | undefined, suiteFile: string | null): string | null {
  const file = attr(attrs, 'file');
  if (file !== undefined && file !== '') return file;
  return suiteFile;
}

function statusOf(children: readonly OrderedNode[]): JunitStatus {
  let error = false;
  let failure = false;
  let skipped = false;
  for (const node of children) {
    for (const [name, value] of entries(node)) {
      if (name === ':@' || !Array.isArray(value)) continue;
      if (name === 'error') error = true;
      else if (name === 'failure') failure = true;
      else if (name === 'skipped') skipped = true;
    }
  }
  if (error) return 'error';
  if (failure) return 'failed';
  if (skipped) return 'skipped';
  return 'passed';
}

function walk(nodes: readonly OrderedNode[], suiteNames: readonly string[], suiteFile: string | null, cases: JunitCase[]): void {
  for (const node of nodes) {
    for (const [name, value] of entries(node)) {
      if (name === ':@' || !Array.isArray(value)) continue;
      if (name === 'testsuite') {
        const named = attr(node[':@'], 'name');
        const nextNames = named === undefined ? suiteNames : [...suiteNames, named];
        const file = attr(node[':@'], 'file');
        const nextFile = file !== undefined && file !== '' ? file : suiteFile;
        walk(value, nextNames, nextFile, cases);
        continue;
      }
      if (name === 'testcase') {
        walk(value, suiteNames, suiteFile, cases);
        const classname = attr(node[':@'], 'classname');
        const testName = attr(node[':@'], 'name');
        cases.push({
          file: fileOf(node[':@'], suiteFile),
          classname: classname === undefined ? null : classname,
          name: testName ?? '',
          suites: suiteNames,
          status: statusOf(value),
        });
        continue;
      }
      walk(value, suiteNames, suiteFile, cases);
    }
  }
}

function readNodes(xml: string): OrderedNode[] | undefined {
  try {
    const parser = new XMLParser({
      ignoreAttributes: false,
      attributeNamePrefix: '',
      removeNSPrefix: true,
      preserveOrder: true,
      isArray: (tagName) => tagName === 'testsuite' || tagName === 'testcase',
      parseTagValue: false,
      parseAttributeValue: false,
      trimValues: false,
      processEntities: false,
      htmlEntities: false,
      ignoreDeclaration: true,
      ignorePiTags: true,
      commentPropName: false,
      cdataPropName: false,
      allowBooleanAttributes: false,
      maxNestedTags: 100,
    });
    // parse() alone accepts a mismatched end tag; validation makes that throw.
    // SAFETY: validation passed, and preserveOrder returns an array of tag nodes.
    const nodes = parser.parse(xml, true) as OrderedNode[];
    return Array.isArray(nodes) ? nodes : undefined;
  } catch {
    return undefined;
  }
}

/** `parsed: false` when the text is not this subset. Never throws. */
// shortcut: nested tags past 100 are parsed:false, raise maxNestedTags if a reporter nests deeper.
export function readJunitReport(xml: string): { parsed: true; cases: JunitCase[] } | { parsed: false } {
  if (!xml.includes('<')) return { parsed: true, cases: [] };
  const nodes = readNodes(xml);
  if (nodes === undefined) return { parsed: false };
  const cases: JunitCase[] = [];
  walk(nodes, [], null, cases);
  return { parsed: true, cases };
}

/** One row for the bare name, and a second for the suite title when it differs. */
export function junitRows(cases: readonly JunitCase[]): Array<{ item: string; ok: boolean; note: JunitStatus }> {
  const rows: Array<{ item: string; ok: boolean; note: JunitStatus }> = [];
  for (const entry of cases) {
    const file = entry.file !== null && entry.file !== ''
      ? entry.file
      : entry.classname !== null && entry.classname !== ''
        ? entry.classname
        : '';
    const ok = entry.status === 'passed';
    const bare = formatTestRef(file, entry.name);
    rows.push({ item: bare, ok, note: entry.status });
    if (entry.suites.length === 0) continue;
    const titled = formatTestRef(file, [...entry.suites, entry.name].join(' > '));
    if (titled !== bare) rows.push({ item: titled, ok, note: entry.status });
  }
  return rows;
}
