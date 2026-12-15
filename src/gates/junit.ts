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

interface SuiteFrame {
  name: string | null;
  file: string | null;
}

interface CaseFrame {
  file: string | null;
  classname: string | null;
  name: string;
  suites: readonly string[];
  error: boolean;
  failure: boolean;
  skipped: boolean;
}

interface OpenFrame {
  name: string;
  case: CaseFrame | null;
}

interface Tag {
  kind: 'start' | 'end' | 'empty';
  name: string;
  attrs: Record<string, string>;
}

interface Cursor {
  xml: string;
  i: number;
}

const NAME_START = /[A-Za-z_:]/;
const NAME_CONT = /[\w:.-]/;

function localName(raw: string): string {
  return raw.slice(raw.lastIndexOf(':') + 1);
}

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

function skipSpace(cursor: Cursor): void {
  const { xml } = cursor;
  while (cursor.i < xml.length && /\s/.test(xml[cursor.i] ?? '')) cursor.i += 1;
}

function readRawName(cursor: Cursor): string | undefined {
  const { xml } = cursor;
  if (!NAME_START.test(xml[cursor.i] ?? '')) return undefined;
  const start = cursor.i;
  cursor.i += 1;
  while (cursor.i < xml.length && NAME_CONT.test(xml[cursor.i] ?? '')) cursor.i += 1;
  return xml.slice(start, cursor.i);
}

function readQuoted(cursor: Cursor): string | undefined {
  const { xml } = cursor;
  const quote = xml[cursor.i];
  if (quote !== '"' && quote !== "'") return undefined;
  cursor.i += 1;
  let value = '';
  while (cursor.i < xml.length) {
    const ch = xml[cursor.i] ?? '';
    if (ch === quote) {
      cursor.i += 1;
      return decodeAttr(value);
    }
    if (ch === '<') return undefined;
    value += ch;
    cursor.i += 1;
  }
  return undefined;
}

function readAttrs(cursor: Cursor): Record<string, string> | undefined {
  const attrs: Record<string, string> = {};
  const { xml } = cursor;
  for (;;) {
    skipSpace(cursor);
    const ch = xml[cursor.i];
    if (ch === undefined) return undefined;
    if (ch === '>' || ch === '/') return attrs;
    const raw = readRawName(cursor);
    if (raw === undefined) return undefined;
    skipSpace(cursor);
    if (xml[cursor.i] !== '=') return undefined;
    cursor.i += 1;
    skipSpace(cursor);
    const value = readQuoted(cursor);
    if (value === undefined) return undefined;
    attrs[localName(raw)] = value;
  }
}

function skipSpecial(cursor: Cursor): boolean {
  const { xml } = cursor;
  if (xml.startsWith('<!--', cursor.i)) {
    const end = xml.indexOf('-->', cursor.i + 4);
    if (end < 0) return false;
    cursor.i = end + 3;
    return true;
  }
  if (xml.startsWith('<![CDATA[', cursor.i)) {
    const end = xml.indexOf(']]>', cursor.i + 9);
    if (end < 0) return false;
    cursor.i = end + 3;
    return true;
  }
  if (xml[cursor.i + 1] === '?') {
    const end = xml.indexOf('?>', cursor.i + 2);
    if (end < 0) return false;
    cursor.i = end + 2;
    return true;
  }
  let j = cursor.i + 2;
  let quote: string | null = null;
  while (j < xml.length) {
    const ch = xml[j] ?? '';
    if (quote !== null) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '>') {
      cursor.i = j + 1;
      return true;
    }
    j += 1;
  }
  return false;
}

function readTag(cursor: Cursor): Tag | 'skip' | undefined {
  const { xml } = cursor;
  if (xml[cursor.i] !== '<') return undefined;
  const next = xml[cursor.i + 1];
  if (next === '?' || next === '!') return skipSpecial(cursor) ? 'skip' : undefined;
  const closing = next === '/';
  cursor.i += closing ? 2 : 1;
  const raw = readRawName(cursor);
  if (raw === undefined) return undefined;
  const name = localName(raw);
  if (closing) {
    skipSpace(cursor);
    if (xml[cursor.i] !== '>') return undefined;
    cursor.i += 1;
    return { kind: 'end', name, attrs: {} };
  }
  const attrs = readAttrs(cursor);
  if (attrs === undefined) return undefined;
  skipSpace(cursor);
  let kind: 'start' | 'empty' = 'start';
  if (xml[cursor.i] === '/') {
    kind = 'empty';
    cursor.i += 1;
  }
  if (xml[cursor.i] !== '>') return undefined;
  cursor.i += 1;
  return { kind, name, attrs };
}

function caseFile(attrs: Record<string, string>, suites: readonly SuiteFrame[]): string | null {
  if (attrs.file !== undefined && attrs.file !== '') return attrs.file;
  for (let index = suites.length - 1; index >= 0; index -= 1) {
    const file = suites[index]?.file;
    if (file !== null && file !== undefined && file !== '') return file;
  }
  return null;
}

function suiteNames(suites: readonly SuiteFrame[]): string[] {
  return suites.flatMap((suite) => (suite.name === null ? [] : [suite.name]));
}

function statusOf(frame: CaseFrame): JunitStatus {
  if (frame.error) return 'error';
  if (frame.failure) return 'failed';
  if (frame.skipped) return 'skipped';
  return 'passed';
}

function toCase(frame: CaseFrame): JunitCase {
  return {
    file: frame.file,
    classname: frame.classname,
    name: frame.name,
    suites: frame.suites,
    status: statusOf(frame),
  };
}

function markChild(parent: OpenFrame | undefined, name: string): void {
  if (parent?.case === null || parent?.case === undefined) return;
  if (name === 'error') parent.case.error = true;
  else if (name === 'failure') parent.case.failure = true;
  else if (name === 'skipped') parent.case.skipped = true;
}

function applyTag(tag: Tag, stack: OpenFrame[], suites: SuiteFrame[], cases: JunitCase[]): boolean {
  if (tag.kind === 'end') {
    const top = stack.pop();
    if (top === undefined || top.name !== tag.name) return false;
    if (top.case !== null) cases.push(toCase(top.case));
    if (tag.name === 'testsuite') suites.pop();
    return true;
  }
  const self = tag.kind === 'empty';
  if (tag.name === 'testsuite') {
    suites.push({
      name: Object.hasOwn(tag.attrs, 'name') ? (tag.attrs.name ?? '') : null,
      file: Object.hasOwn(tag.attrs, 'file') ? (tag.attrs.file ?? '') : null,
    });
    if (self) suites.pop();
  }
  markChild(stack.at(-1), tag.name);
  if (tag.name === 'testcase') {
    const frame: CaseFrame = {
      file: caseFile(tag.attrs, suites),
      classname: Object.hasOwn(tag.attrs, 'classname') ? (tag.attrs.classname ?? null) : null,
      name: tag.attrs.name ?? '',
      suites: suiteNames(suites),
      error: false,
      failure: false,
      skipped: false,
    };
    if (self) cases.push(toCase(frame));
    else stack.push({ name: 'testcase', case: frame });
    return true;
  }
  if (!self) stack.push({ name: tag.name, case: null });
  return true;
}

function collectCases(xml: string): JunitCase[] | undefined {
  const cursor: Cursor = { xml, i: 0 };
  const stack: OpenFrame[] = [];
  const suites: SuiteFrame[] = [];
  const cases: JunitCase[] = [];
  while (cursor.i < xml.length) {
    if (xml[cursor.i] !== '<') {
      cursor.i += 1;
      continue;
    }
    const tag = readTag(cursor);
    if (tag === undefined) return undefined;
    if (tag === 'skip') continue;
    if (!applyTag(tag, stack, suites, cases)) return undefined;
  }
  return stack.length === 0 ? cases : undefined;
}

/** `parsed: false` when the text is not this subset. Never throws. */
// shortcut: JUnit subset only (testcase, testsuite, failure, error, skipped, file, classname, name). Not a general XML parser; upgrade when a runner emits nested default-namespace markup this scanner rejects.
export function readJunitReport(xml: string): { parsed: true; cases: JunitCase[] } | { parsed: false } {
  const cases = collectCases(xml);
  return cases === undefined ? { parsed: false } : { parsed: true, cases };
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
    const bare = `${file}::${entry.name}`;
    rows.push({ item: bare, ok, note: entry.status });
    if (entry.suites.length === 0) continue;
    const titled = `${file}::${[...entry.suites, entry.name].join(' > ')}`;
    if (titled !== bare) rows.push({ item: titled, ok, note: entry.status });
  }
  return rows;
}
