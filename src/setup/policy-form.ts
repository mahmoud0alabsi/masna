// One change made in the policy form, applied to the file's text. Only the value that changes is
// rewritten, so comments and layout stay as the owner wrote them. The result is read back and
// compared with what the change should mean; a file that cannot be edited that way is refused.

import { isDeepStrictEqual } from 'node:util';
import YAML from 'yaml';
import { yamlQuote } from './repo-detect.ts';

export type PolicyOp =
  | { op: 'add-path'; list: 'rules' | 'tripwires'; index: number; path: string }
  | { op: 'remove-path'; list: 'rules' | 'tripwires'; index: number; path: string }
  | { op: 'add-rule'; tier: 'low' | 'medium' | 'high'; path: string }
  | { op: 'add-tripwire'; name: string; path: string }
  | { op: 'remove-item'; list: 'rules' | 'tripwires'; index: number }
  | { op: 'rename-tripwire'; index: number; name: string }
  | { op: 'default-tier'; tier: 'low' | 'medium' | 'high' }
  | { op: 'auto-merge'; tier: 'low' | 'medium'; action: 'auto' | 'human' }
  | { op: 'limit'; tier: 'low' | 'medium'; key: 'max_lines' | 'max_files'; value: number | null }
  | { op: 'command'; key: 'install_command' | 'test_command'; value: string };

type Path = (string | number)[];

const TIERS = ['low', 'medium', 'high'];
const MAX_VALUE = 500;

/** The op as sent by the dashboard, or why it cannot be used. */
export function readOp(v: unknown): PolicyOp | { error: string } {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, any>;
  const bad = { error: 'Masna did not understand that change.' };
  const text = (s: unknown) => typeof s === 'string' && s.trim().length > 0 && s.length <= MAX_VALUE && !/[\x00-\x1f\x7f-\x9f\u2028\u2029]/.test(s);
  const list = o.list === 'rules' || o.list === 'tripwires';
  const index = Number.isInteger(o.index) && o.index >= 0;
  switch (o.op) {
    case 'add-path':
    case 'remove-path':
      return list && index && text(o.path) ? { op: o.op, list: o.list, index: o.index, path: o.path.trim() } : { error: 'Write a path, such as src/auth/**.' };
    case 'add-rule':
      return TIERS.includes(o.tier) && text(o.path) ? { op: o.op, tier: o.tier, path: o.path.trim() } : { error: 'Write a path, such as src/auth/**.' };
    case 'add-tripwire':
      return text(o.name) && text(o.path) ? { op: o.op, name: o.name.trim(), path: o.path.trim() } : { error: 'Give the group a name and at least one path.' };
    case 'remove-item':
      return list && index ? { op: o.op, list: o.list, index: o.index } : bad;
    case 'rename-tripwire':
      return index && text(o.name) ? { op: o.op, index: o.index, name: o.name.trim() } : { error: 'A group needs a name.' };
    case 'default-tier':
      return TIERS.includes(o.tier) ? { op: o.op, tier: o.tier } : bad;
    case 'auto-merge':
      return (o.tier === 'low' || o.tier === 'medium') && (o.action === 'auto' || o.action === 'human') ? { op: o.op, tier: o.tier, action: o.action } : bad;
    case 'limit':
      return (o.tier === 'low' || o.tier === 'medium') && (o.key === 'max_lines' || o.key === 'max_files') && (o.value === null || (Number.isSafeInteger(o.value) && o.value >= 0))
        ? { op: o.op, tier: o.tier, key: o.key, value: o.value }
        : { error: 'A limit is a whole number.' };
    case 'command':
      return (o.key === 'install_command' || o.key === 'test_command') && typeof o.value === 'string' && (!o.value.trim() || text(o.value))
        ? { op: o.op, key: o.key, value: o.value.trim() }
        : { error: 'A command is one line.' };
    default:
      return bad;
  }
}

/** Applies one change. Throws when the file cannot take it without being rewritten. */
export function applyOp(text: string, op: PolicyOp): string {
  const doc = YAML.parseDocument(text);
  if (doc.errors.length) throw new Error(doc.errors[0].message);
  if (!YAML.isMap(doc.contents)) throw new Error('the file is not a list of settings');
  const want = structuredClone(doc.toJS()) as any;
  const asList = (v: any): any[] => (Array.isArray(v) ? v : v ? [v] : []);
  let out: string;

  switch (op.op) {
    case 'add-path': {
      const item = want[op.list]?.[op.index];
      if (!item) throw new Error('that group is no longer in the file');
      const paths = asList(item.paths);
      if (paths.includes(op.path)) return text;
      item.paths = [...paths, op.path];
      out = addToSeq(text, doc, [op.list, op.index, 'paths'], op.path);
      break;
    }
    case 'remove-path': {
      const item = want[op.list]?.[op.index];
      const paths = asList(item?.paths);
      const at = paths.indexOf(op.path);
      if (at < 0) throw new Error('that path is no longer in the file');
      if (paths.length === 1) {
        // A group without a path is not allowed: the last path takes its group with it.
        return applyOp(text, { op: 'remove-item', list: op.list, index: op.index });
      }
      item.paths = paths.filter((_, i) => i !== at);
      out = removeFromSeq(text, doc, [op.list, op.index, 'paths'], at);
      break;
    }
    case 'add-rule': {
      const names = new Set(asList(want.rules).map((r) => r?.name));
      let name = `${op.tier}-risk`;
      for (let n = 2; names.has(name); n++) name = `${op.tier}-risk-${n}`;
      want.rules = [...asList(want.rules), { name, paths: [op.path], tier: op.tier }];
      out = appendItem(text, doc, 'rules', [`name: ${name}`, `paths: [${quote(op.path)}]`, `tier: ${op.tier}`]);
      break;
    }
    case 'add-tripwire': {
      want.tripwires = [...asList(want.tripwires), { name: op.name, paths: [op.path] }];
      out = appendItem(text, doc, 'tripwires', [`name: ${scalar(op.name)}`, `paths: [${quote(op.path)}]`]);
      break;
    }
    case 'remove-item': {
      if (!want[op.list]?.[op.index]) throw new Error('that group is no longer in the file');
      want[op.list].splice(op.index, 1);
      out = removeFromSeq(text, doc, [op.list], op.index);
      break;
    }
    case 'rename-tripwire': {
      const item = want.tripwires?.[op.index];
      if (!item) throw new Error('that group is no longer in the file');
      item.name = op.name;
      out = setScalar(text, doc, ['tripwires', op.index, 'name'], op.name, scalar(op.name));
      break;
    }
    case 'default-tier':
      want.default_tier = op.tier;
      out = setScalar(text, doc, ['default_tier'], op.tier, op.tier);
      break;
    case 'auto-merge':
      want.auto_merge = { ...want.auto_merge, [op.tier]: op.action };
      out = setScalar(text, doc, ['auto_merge', op.tier], op.action, op.action);
      break;
    case 'limit': {
      const lim = { ...want.size_limits?.[op.tier] };
      if (op.value === null) {
        if (!(op.key in lim)) return text;
        delete lim[op.key];
        want.size_limits = { ...want.size_limits, [op.tier]: lim };
        out = removeKey(text, doc, ['size_limits', op.tier], op.key);
      } else {
        lim[op.key] = op.value;
        want.size_limits = { ...want.size_limits, [op.tier]: lim };
        out = setScalar(text, doc, ['size_limits', op.tier, op.key], op.value, String(op.value));
      }
      break;
    }
    case 'command':
      want.pipeline = { ...want.pipeline, [op.key]: op.value };
      out = setScalar(text, doc, ['pipeline', op.key], op.value, yamlQuote(op.value));
      break;
  }

  const read = YAML.parseDocument(out);
  if (read.errors.length || !isDeepStrictEqual(normal(read.toJS()), normal(want))) throw new Error('the file is laid out in a way the form cannot change');
  return out;
}

/** An emptied list reads back as null or as nothing at all; both mean the same. */
function normal(v: any): any {
  if (Array.isArray(v)) return v.length ? v.map(normal) : undefined;
  if (v && typeof v === 'object') {
    const out = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, normal(x)]).filter(([, x]) => x !== undefined && x !== null));
    return Object.keys(out).length ? out : undefined;
  }
  return v;
}

const quote = (s: string) => JSON.stringify(s);
/** A plain word stays plain; anything YAML could read another way is quoted. */
const scalar = (s: string) => (/^[A-Za-z][\w .-]*$/.test(s) && !/^(true|false|null|yes|no|on|off)$/i.test(s) && s === s.trim() ? s : quote(s));

const eolOf = (text: string) => (text.includes('\r\n') ? '\r\n' : '\n');
const lineStart = (text: string, at: number) => text.lastIndexOf('\n', at - 1) + 1;
const lineEnd = (text: string, at: number) => {
  const n = text.indexOf('\n', at);
  return n < 0 ? text.length : n + 1;
};
const splice = (text: string, from: number, to: number, put: string) => text.slice(0, from) + put + text.slice(to);
/** Where a node's own text ends, without the blank lines and comments after it. */
function endOf(text: string, node: any): number {
  if (YAML.isMap(node) && !node.flow && node.items.length) {
    const last = node.items.at(-1)!;
    return endOf(text, last.value ?? last.key);
  }
  if (YAML.isSeq(node) && !node.flow && node.items.length) return endOf(text, node.items.at(-1));
  let end = node.range[1];
  while (end > node.range[0] && /\s/.test(text[end - 1])) end--;
  return end;
}

const pairOf = (map: any, key: string) => (YAML.isMap(map) ? map.items.find((p: any) => (p.key as any)?.value === key) : undefined);

function addToSeq(text: string, doc: YAML.Document, path: Path, value: string): string {
  const seq: any = doc.getIn(path, true);
  if (YAML.isScalar(seq) && seq.range) {
    // "paths: src/**" with a single path becomes a list.
    return splice(text, seq.range[0], seq.range[1], `[${quote(String(seq.value))}, ${quote(value)}]`);
  }
  if (!YAML.isSeq(seq) || !seq.range || !seq.items.length) throw new Error('its paths are not a list');
  const last: any = seq.items.at(-1);
  if (seq.flow) return splice(text, last.range[1], last.range[1], `, ${quote(value)}`);
  const dash = text.slice(lineStart(text, last.range[0]), last.range[0]);
  const at = lineEnd(text, last.range[1]);
  const eol = eolOf(text);
  return splice(text, at, at, `${text[at - 1] === '\n' ? '' : eol}${dash}${quote(value)}${eol}`);
}

function removeFromSeq(text: string, doc: YAML.Document, path: Path, index: number): string {
  const seq: any = doc.getIn(path, true);
  if (!YAML.isSeq(seq) || !seq.items[index]) throw new Error('it is not a list');
  const item: any = seq.items[index];
  if (seq.flow) {
    const from = index === 0 ? item.range[0] : (seq.items[index - 1] as any).range[1];
    const to = index === 0 ? (seq.items[1] as any)?.range[0] ?? item.range[1] : item.range[1];
    return splice(text, from, to, '');
  }
  // A block item goes with its whole lines, the dash included.
  return splice(text, lineStart(text, item.range[0]), lineEnd(text, endOf(text, item)), '');
}

function appendItem(text: string, doc: YAML.Document, key: 'rules' | 'tripwires', lines: string[]): string {
  const eol = eolOf(text);
  const block = (indent: string) => lines.map((l, i) => `${indent}${i ? '  ' : '- '}${l}`).join(eol) + eol;
  const seq: any = doc.get(key, true);
  if (seq === undefined) return `${text}${text.endsWith('\n') ? '' : eol}${eol}${key}:${eol}${block('  ')}`;
  if (YAML.isSeq(seq) && !seq.flow && seq.items.length) {
    const first: any = seq.items[0];
    const head = text.slice(lineStart(text, first.range[0]), first.range[0]);
    const indent = head.slice(0, head.indexOf('-'));
    const at = lineEnd(text, endOf(text, seq.items.at(-1)));
    return splice(text, at, at, `${text[at - 1] === '\n' ? '' : eol}${block(indent)}`);
  }
  // "rules: []" or "rules:" with nothing under it.
  const pair: any = pairOf(doc.contents, key);
  const from = pair.key.range[1];
  const to = seq?.range ? lineEnd(text, seq.range[1]) : lineEnd(text, from);
  return splice(text, from, to, `:${eol}${block('  ')}`);
}

/** Sets a value, adding the keys above it that are not there yet. */
function setScalar(text: string, doc: YAML.Document, path: Path, value: unknown, written: string): string {
  const eol = eolOf(text);
  const node: any = doc.getIn(path, true);
  if (node !== undefined && node !== null) {
    if (!YAML.isScalar(node) || !node.range || node.anchor || node.tag) throw new Error(`${path.join('.')} is not plain text`);
    if (node.value === value) return text;
    const [from, to] = node.range;
    return splice(text, from, to, `${text[from - 1] === ':' ? ' ' : ''}${written}`);
  }
  // The deepest map on the way that is there.
  let depth = path.length - 1;
  while (depth > 0 && !YAML.isMap(doc.getIn(path.slice(0, depth), true))) depth--;
  const map: any = depth ? doc.getIn(path.slice(0, depth), true) : doc.contents;
  const missing = path.slice(depth) as string[];
  const nest = (indent: string) => missing.map((k, i) => `${indent}${'  '.repeat(i)}${k}:${i === missing.length - 1 ? ` ${written}` : ''}`).join(eol);
  if (map.flow) {
    if (missing.length > 1) throw new Error(`${path.join('.')} cannot be added on one line`);
    const last = map.items.at(-1);
    const at = last ? endOf(text, last.value ?? last.key) : map.range[0] + 1;
    return splice(text, at, at, `${last ? ', ' : ' '}${missing[0]}: ${written}`);
  }
  if (depth === 0) return `${text}${text.endsWith('\n') ? '' : eol}${eol}${nest('')}${eol}`;
  const existing = pairOf(doc.getIn(path.slice(0, depth - 1), true) ?? doc.contents, String(path[depth - 1]));
  if (!existing) throw new Error(`${path.join('.')} has no place in the file`);
  if (!map.items.length) throw new Error(`${path.slice(0, depth).join('.')} is empty`);
  const first = map.items[0].key.range[0];
  const indent = ' '.repeat(first - lineStart(text, first));
  const last = map.items.at(-1);
  const at = lineEnd(text, endOf(text, last.value ?? last.key));
  return splice(text, at, at, `${text[at - 1] === '\n' ? '' : eol}${nest(indent)}${eol}`);
}

function removeKey(text: string, doc: YAML.Document, path: Path, key: string): string {
  const map: any = doc.getIn(path, true);
  const at = YAML.isMap(map) ? map.items.findIndex((p: any) => p.key?.value === key) : -1;
  if (!YAML.isMap(map) || at < 0) throw new Error(`${key} is not there`);
  const pair: any = map.items[at];
  const end = endOf(text, pair.value ?? pair.key);
  if (map.flow) {
    const prev: any = map.items[at - 1];
    const next: any = map.items[at + 1];
    if (prev) return splice(text, endOf(text, prev.value ?? prev.key), end, '');
    return splice(text, pair.key.range[0], next ? next.key.range[0] : end, '');
  }
  return splice(text, lineStart(text, pair.key.range[0]), lineEnd(text, end), '');
}
