// The diff inside the task page and "What to read": the words of the three groups, the file
// list of the Changes tab, where a reviewer's note goes in a file's diff, and which files the
// person has ticked as viewed. The split itself is decided by the engine (src/api/reading.ts);
// everything here is how it is shown. Pure, so each rule is tested alone.

import type { DiffFile, DiffHunk, DiffLine, DiffView, ReadGroup, ReadSplit } from '@api/types.ts';
import type { FindingRow } from './findings';

const n = (x: number) => x.toLocaleString('en-US');

export const GROUPS: ReadGroup[] = ['read', 'covered', 'mechanical'];
/** The group names in the file list of the Changes tab. */
export const GROUP_TITLES: Record<ReadGroup, string> = { read: 'Read', covered: 'Covered by tests', mechanical: 'Mechanical' };

/** "1,096 of 2,218 lines": how much of the change is to read. */
export const readCount = (r: { lines: number; total: number }): string => `${n(r.lines)} of ${n(r.total)} line${r.total === 1 ? '' : 's'}`;
/** The line under an Inbox row's bar. */
export const readBarText = (r: { lines: number; total: number }): string => `Read ${readCount(r)}`;

/** The three parts of the bar, as line counts. Parts with no lines are left out. */
export function barParts(r: { lines: number; covered: number; total: number }): { group: ReadGroup; lines: number }[] {
  const parts: { group: ReadGroup; lines: number }[] = [
    { group: 'read', lines: r.lines },
    { group: 'covered', lines: r.covered },
    { group: 'mechanical', lines: Math.max(0, r.total - r.lines - r.covered) },
  ];
  return parts.filter((p) => p.lines > 0);
}

/**
 * The legend under the bar. The words say what the engine's rule puts in each group: to read is
 * what the reviewers flagged plus the code no test written first proves; the first part says "lines".
 */
export function readLegend(split: ReadSplit): { group: ReadGroup; text: string }[] {
  const words: Record<ReadGroup, string> = {
    read: 'Read: flagged by reviewers or not proven by a test',
    covered: 'Covered by tests that failed before',
    mechanical: 'Mechanical: tests, docs, styles',
  };
  const shown = GROUPS.filter((g) => split[g].lines > 0 || split[g].files > 0);
  return shown.map((g, i) => ({ group: g, text: `${words[g]}, ${n(split[g].lines)}${i === 0 ? ` line${split[g].lines === 1 ? '' : 's'}` : ''}` }));
}

/** A path as its folder (with the last slash) and its file name. */
export function splitPath(path: string): [string, string] {
  const cut = path.lastIndexOf('/');
  return cut < 0 ? ['', path] : [path.slice(0, cut + 1), path.slice(cut + 1)];
}

/** "+108 −13"; a side with nothing is left out, unless both are nothing. */
export function lineCounts(f: { additions: number; deletions: number }): { added: string | null; removed: string | null } {
  const added = f.additions > 0 || f.deletions === 0 ? `+${n(f.additions)}` : null;
  const removed = f.deletions > 0 ? `−${n(f.deletions)}` : null;
  return { added, removed };
}

/** How the Changes tab groups its list: by what there is to read, or by the policy's risk level. */
export type GroupBy = 'read' | 'risk';
export type RiskGroup = 'high' | 'norule' | 'medium' | 'low' | 'unrated';
export const RISK_TITLES: Record<RiskGroup, string> = { high: 'High risk', norule: 'No rule covers', medium: 'Medium', low: 'Low', unrated: 'Not rated' };
const RISKS = Object.keys(RISK_TITLES) as RiskGroup[];

export const riskGroup = (f: Pick<DiffFile, 'risk'>): RiskGroup => (!f.risk ? 'unrated' : f.risk.noRule ? 'norule' : f.risk.level);
/** A stable sort: files of one level keep the order given. */
const byRisk = (files: DiffFile[]): DiffFile[] => [...files].sort((a, b) => RISKS.indexOf(riskGroup(a)) - RISKS.indexOf(riskGroup(b)));

/** Every file in the order the Changes tab lists them: to read (flagged first), covered, mechanical. */
export function fileOrder(d: Pick<DiffView, 'files' | 'toRead'>, by: GroupBy = 'read'): DiffFile[] {
  const byPath = new Map(d.files.map((f) => [f.path, f]));
  const read = d.toRead.map((p) => byPath.get(p)).filter((f): f is DiffFile => Boolean(f && f.group === 'read'));
  const listed = new Set(read);
  // A file the reading order does not name still shows, after the ones it names.
  const others = d.files.filter((f) => f.group === 'read' && !listed.has(f));
  const groups = [[...read, ...others], d.files.filter((f) => f.group === 'covered'), d.files.filter((f) => f.group === 'mechanical')];
  const drawn = by === 'risk' ? RISKS.map((level) => groups.flat().filter((f) => riskGroup(f) === level)) : groups.map(byRisk);
  return drawn.flatMap((g) => treeRows(g).flatMap((r) => (r.kind === 'file' ? [r.file] : [])));
}

export type TreeRow = { kind: 'dir'; name: string; depth: number; path: string } | { kind: 'file'; name: string; depth: number; file: DiffFile };

interface Node {
  dirs: Map<string, Node>;
  files: DiffFile[];
  /** Where its first file stands in the order given, and whether one below has findings. */
  first: number;
  flagged: boolean;
}

/**
 * Files as a folder tree, top to bottom. In each folder what has findings comes first, and the rest
 * keeps the order given. A folder that holds only one folder shares its line.
 */
export function treeRows(files: DiffFile[]): TreeRow[] {
  const node = (first: number): Node => ({ dirs: new Map(), files: [], first, flagged: false });
  const root = node(0);
  files.forEach((f, i) => {
    let at = root;
    for (const part of f.path.split('/').slice(0, -1)) {
      let next = at.dirs.get(part);
      if (!next) at.dirs.set(part, (next = node(i)));
      if (f.findings > 0) next.flagged = true;
      at = next;
    }
    at.files.push(f);
  });
  const rows: TreeRow[] = [];
  const walk = (at: Node, depth: number, prefix: string) => {
    const children = [
      ...[...at.dirs].map(([name, dir]) => ({ flagged: dir.flagged, first: dir.first, draw: () => folder(name, dir, depth, prefix) })),
      ...at.files.map((file) => ({ flagged: file.findings > 0, first: files.indexOf(file), draw: () => void rows.push({ kind: 'file', name: splitPath(file.path)[1], depth, file }) })),
    ];
    for (const c of children.sort((a, b) => Number(b.flagged) - Number(a.flagged) || a.first - b.first)) c.draw();
  };
  const folder = (name: string, dir: Node, depth: number, prefix: string) => {
    while (!dir.files.length && dir.dirs.size === 1) {
      const [[child, next]] = dir.dirs;
      name = `${name}/${child}`;
      dir = next;
    }
    const path = `${prefix}${name}/`;
    rows.push({ kind: 'dir', name, depth, path });
    walk(dir, depth + 1, path);
  };
  walk(root, 0, '');
  return rows;
}

/** The rows with everything inside a closed folder left out. */
export function openRows(rows: TreeRow[], closed: (dirPath: string) => boolean): TreeRow[] {
  let hidden: number | null = null;
  return rows.filter((r) => {
    if (hidden !== null && r.depth > hidden) return false;
    hidden = r.kind === 'dir' && closed(r.path) ? r.depth : null;
    return true;
  });
}

/** The files the list is narrowed to: those whose path has every typed word, and with `flagged` only those with findings. */
export function filterDiff<T extends Pick<DiffView, 'files' | 'toRead'>>(d: T, query: string, flagged: boolean, high = false): T {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length && !flagged && !high) return d;
  return { ...d, files: d.files.filter((f) => (!flagged || f.findings > 0) && (!high || f.risk?.level === 'high') && words.every((w) => f.path.toLowerCase().includes(w))) };
}

/** The next file not ticked as viewed, after the open one and then from the top; null when all are. */
export function nextUnviewed(order: DiffFile[], current: string, viewed: string[]): DiffFile | null {
  const at = order.findIndex((f) => f.path === current);
  return [...order.slice(at + 1), ...order.slice(0, Math.max(0, at))].find((f) => !viewed.includes(f.path)) ?? null;
}

/** How many unchanged lines the file has after its last hunk, when its whole length is `total`. */
export function tailLines(hunks: DiffHunk[], total: number): number {
  const h = hunks.at(-1);
  return h ? Math.max(0, total - (newStartOf(h) + h.newLines) + 1) : 0;
}

// A side with no lines in a hunk is numbered by the line before it.
const newStartOf = (h: DiffHunk) => (h.newLines ? h.newStart : h.newStart + 1);
const oldStartOf = (h: DiffHunk) => (h.oldLines ? h.oldStart : h.oldStart + 1);

/** The key of the gap after the last hunk; every other gap is keyed by the new line its hunk starts at. */
export const TAIL = 0;

/** The hunks with the opened gaps filled from the file's lines, neighbours joined into one. */
export function fillGaps(hunks: DiffHunk[], lines: string[], open: ReadonlySet<number>): DiffHunk[] {
  const context = (from: number, count: number, shift: number): DiffLine[] =>
    lines.slice(from - 1, from - 1 + count).map((text, i) => ({ kind: 'ctx', old: from + i + shift, new: from + i, text }));
  const out: DiffHunk[] = [];
  let newEnd = 1;
  for (const h of hunks) {
    const start = newStartOf(h);
    const before = open.has(h.newStart) ? context(newEnd, start - newEnd, oldStartOf(h) - start) : [];
    if (before.length) {
      const prev = out.at(-1);
      const oldStart = oldStartOf(h) - before.length;
      const newStart = start - before.length;
      if (prev) {
        out[out.length - 1] = { ...prev, oldLines: prev.oldLines + before.length + h.oldLines, newLines: prev.newLines + before.length + h.newLines, lines: [...prev.lines, ...before, ...h.lines] };
      } else out.push({ ...h, oldStart, newStart, oldLines: before.length + h.oldLines, newLines: before.length + h.newLines, lines: [...before, ...h.lines] });
    } else out.push(h);
    newEnd = start + h.newLines;
  }
  const last = out.at(-1);
  if (last && open.has(TAIL)) {
    const start = newStartOf(last);
    const after = context(start + last.newLines, tailLines(out, lines.length), oldStartOf(last) + last.oldLines - (start + last.newLines));
    out[out.length - 1] = { ...last, oldLines: last.oldLines + after.length, newLines: last.newLines + after.length, lines: [...last.lines, ...after] };
  }
  return out;
}

/** How many files of a group that can be skimmed show before "N more". */
export const TREE_LIMIT = 5;

export interface TreeGroup {
  group: ReadGroup | RiskGroup;
  title: string;
  count: number;
  files: DiffFile[];
  /** The same files under their folders, as the list draws them. */
  rows: TreeRow[];
  /** Files folded under "N more". */
  more: number;
}

/**
 * The file list by group. Everything to read (or of more than low risk) is listed; the other
 * groups show their first few files and fold the rest, except the open file and files with
 * findings, which always show.
 */
export function fileTree(d: Pick<DiffView, 'files' | 'toRead'>, opts: { selected?: string | null; open?: ReadonlySet<ReadGroup | RiskGroup>; limit?: number; by?: GroupBy } = {}): TreeGroup[] {
  const limit = opts.limit ?? TREE_LIMIT;
  const by = opts.by ?? 'read';
  const order = fileOrder(d, by);
  const groups: (ReadGroup | RiskGroup)[] = by === 'risk' ? RISKS : GROUPS;
  return groups.map((g) => {
    const all = order.filter((f) => (by === 'risk' ? riskGroup(f) : f.group) === g);
    const skim = by === 'risk' ? g === 'low' : g !== 'read';
    const fold = skim && !opts.open?.has(g) && all.length > limit + 1;
    const files = fold ? all.filter((f, i) => i < limit || f.path === opts.selected || f.findings > 0) : all;
    const title = by === 'risk' ? RISK_TITLES[g as RiskGroup] : GROUP_TITLES[g as ReadGroup];
    return { group: g, title, count: all.length, files, rows: treeRows(files), more: all.length - files.length };
  }).filter((g) => g.count > 0);
}

/** The file to open: the one asked for when the change has it, else the first in reading order. */
export function pickFile(d: Pick<DiffView, 'files' | 'toRead'>, asked: string | null | undefined, by: GroupBy = 'read'): DiffFile | null {
  const order = fileOrder(d, by);
  return order.find((f) => f.path === asked) ?? order[0] ?? null;
}

/** The file one step up or down the list from the open one; stays at the ends. */
export function stepFile(order: DiffFile[], current: string | null | undefined, step: 1 | -1): DiffFile | null {
  if (!order.length) return null;
  const at = order.findIndex((f) => f.path === current);
  if (at < 0) return order[0];
  return order[Math.min(order.length - 1, Math.max(0, at + step))];
}

export type DiffRow =
  | { kind: 'line'; line: DiffLine; notes: FindingRow[] }
  /** Unchanged lines the diff does not carry, between two hunks or above the first. */
  | { kind: 'gap'; lines: number; section?: string; before: number };

/** The findings on one file, split into those that sit under a line of its diff and those that cannot. */
export function placeNotes(file: Pick<DiffFile, 'path' | 'previousPath' | 'hunks'>, findings: FindingRow[]): { byLine: Map<number, FindingRow[]>; top: FindingRow[] } {
  const byLine = new Map<number, FindingRow[]>();
  const top: FindingRow[] = [];
  const shown: number[] = [];
  for (const h of file.hunks) for (const l of h.lines) if (l.new !== null) shown.push(l.new);
  for (const f of findings) {
    if (!f.file || (f.file !== file.path && f.file !== file.previousPath)) continue;
    // Under the last line of its range that the diff shows, so the note follows the code it is about.
    const at = f.lines ? shown.filter((x) => x >= f.lines![0] && x <= f.lines![1]).at(-1) : undefined;
    if (at === undefined) top.push(f);
    else byLine.set(at, [...(byLine.get(at) ?? []), f]);
  }
  return { byLine, top };
}

/** A file's diff as rows: its lines, each with the notes that go under it, and one row for each run of lines left out. */
export function diffRows(file: Pick<DiffFile, 'path' | 'previousPath' | 'hunks'>, findings: FindingRow[] = []): { rows: DiffRow[]; top: FindingRow[] } {
  const { byLine, top } = placeNotes(file, findings);
  const rows: DiffRow[] = [];
  let oldEnd = 1;
  for (const h of file.hunks) {
    // A new or emptied file starts at line 0: nothing is left out above it.
    const skipped = Math.max(0, (h.oldStart || 1) - oldEnd);
    if (skipped > 0 || rows.length > 0) rows.push({ kind: 'gap', lines: skipped, before: h.newStart, ...(h.section ? { section: h.section } : {}) });
    for (const line of h.lines) rows.push({ kind: 'line', line, notes: line.new !== null ? (byLine.get(line.new) ?? []) : [] });
    oldEnd = (h.oldStart || 1) + h.oldLines;
  }
  return { rows, top };
}

/** What a gap row says. */
export const gapText = (lines: number): string => (lines > 0 ? `${n(lines)} unchanged line${lines === 1 ? '' : 's'}` : 'Further down');

/** Where a note that has no line in the diff points: "Lines 95 to 108, not in this diff". */
export function noteWhere(f: Pick<FindingRow, 'lines'>): string | null {
  if (!f.lines) return null;
  return f.lines[0] === f.lines[1] ? `Line ${f.lines[0]}, not in this diff` : `Lines ${f.lines[0]} to ${f.lines[1]}, not in this diff`;
}

/** "Reviewer, agreed by challenger": who raised a finding, as the note's heading. */
export function noteHeading(who: string): string {
  const s = who.trim().replace(/\.$/, '');
  if (s === 'Reviewer and challenger agree') return 'Reviewer, agreed by challenger';
  if (s === 'Raised by the challenger') return 'Challenger';
  return s
    .replace(/\. Challenger agrees$/, ', agreed by challenger')
    .replace(/\. The challenger disagrees$/, ', the challenger disagrees')
    .replace(/\. The challenger rated it lower$/, ', rated lower by the challenger');
}

/** Why a file shows no lines, or not all of them; null when its whole diff is there. */
export function missingText(f: Pick<DiffFile, 'missing' | 'cut' | 'hunks' | 'status' | 'previousPath'>): string | null {
  if (f.missing === 'binary') return 'This is a binary file, so there are no lines to show.';
  if (f.missing === 'too_large') return 'This file is too large to show here.';
  if (f.missing === 'not_read') return null;
  if (f.cut) {
    const shown = f.hunks.reduce((sum, h) => sum + h.lines.length, 0);
    return `Only the first ${n(shown)} lines are shown. ${n(f.cut)} more are left out.`;
  }
  if (f.hunks.length === 0) return f.status === 'renamed' && f.previousPath ? `Renamed from ${f.previousPath}. No line changed.` : 'No line changed.';
  return null;
}

/** What to say when the diff could not be read at all. */
export function diffErrorText(error: DiffView['error']): string | null {
  if (error === 'unreachable') return 'Masna could not get the diff from GitHub just now.';
  if (error === 'too_large') return 'This change is too large for GitHub to give as one diff.';
  return null;
}

/**
 * What the Review tab says in place of "What to read" when there is no split to draw: the diff is
 * still being read, it could not be loaded, or the pull request changes nothing. Null when the
 * split can be drawn (the engine keeps the file list from the gate's record even when GitHub
 * does not answer), and for a task with no pull request.
 */
export function readingNote(r: { hasPr: boolean; diff: Pick<DiffView, 'split' | 'error'> | null; error: string | null }): { text: string; loading?: true } | null {
  if (!r.hasPr) return null;
  if (r.diff) {
    if (r.diff.split.total.files > 0) return null;
    return { text: r.diff.error ? `${diffErrorText(r.diff.error)} There is no reading split to show.` : 'The gate has not read this pull request’s files yet, so there is no reading split.' };
  }
  if (r.error) return { text: 'The diff could not be loaded just now, so there is no reading split to show.' };
  return { text: 'Reading the change…', loading: true };
}

/** Where the ticked "Viewed" files of one pull request at one commit are kept, per browser. A new commit starts fresh. */
export const viewedKey = (project: string, pr: number | null, head: string | null): string => `sf:viewed:${project}#${pr ?? ''}@${head ?? ''}`;

/** Where the unchanged lines of one file are read from. */
export function fileLinesUrl(d: Pick<DiffView, 'project' | 'pr' | 'taskId'>, path: string): string {
  const q = `?path=${encodeURIComponent(path)}`;
  return d.pr ? `/api/projects/${encodeURIComponent(d.project)}/prs/${d.pr}/file${q}` : `/api/tasks/${d.taskId}/file${q}`;
}

/** The saved list of viewed paths; anything else that was stored reads as none. */
export function readViewed(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function setViewed(list: string[], path: string, on: boolean): string[] {
  const rest = list.filter((p) => p !== path);
  return on ? [...rest, path] : rest;
}

/** "3 of 25 viewed", once any file is ticked. */
export const viewedCount = (files: { path: string }[], viewed: string[]): string | null => {
  const seen = files.filter((f) => viewed.includes(f.path)).length;
  return seen ? `${seen} of ${files.length} viewed` : null;
};

/**
 * A short mark of everything the Changes tab draws from a diff. Two answers with the same mark
 * show the same thing, so a live refresh that brings nothing new does not redraw thousands of lines.
 */
export function diffStamp(d: DiffView): string {
  const files = d.files.map((f) => [f.path, f.group, f.reason, f.findings, f.additions, f.deletions, f.risk ? `${riskGroup(f)} ${f.risk.why}` : '', f.missing ?? '', f.cut ?? 0, f.hunks.length].join('|'));
  return [d.project, d.pr, d.unpushed ?? '', d.headSha ?? '', d.error ?? '', d.capped ? 1 : 0, d.toRead.join(','), ...files].join('\n');
}
