import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { DiffFile, DiffHunk, DiffView, ReadGroup } from '../../src/api/types.ts';
import {
  fillGaps, filterDiff, nextUnviewed, openRows, TAIL, tailLines, treeRows,
  barParts, diffErrorText, diffRows, diffStamp, fileOrder, fileTree, gapText, lineCounts, missingText, noteHeading, noteWhere, pickFile, placeNotes,
  readBarText, readCount, readingNote, readLegend, readViewed, setViewed, splitPath, stepFile, viewedCount, viewedKey,
} from '../lib/diff.ts';
import type { FindingRow } from '../lib/findings.ts';
import { inboxOrder, inboxOf } from '../lib/inbox.ts';

const file = (path: string, group: ReadGroup, over: Partial<DiffFile> = {}): DiffFile => ({ path, status: 'modified', additions: 3, deletions: 1, group, reason: 'r', findings: 0, hunks: [], ...over });
const hunk = (oldStart: number, newStart: number, kinds: string, section?: string): DiffHunk => {
  let o = oldStart;
  let nw = newStart;
  const lines = [...kinds].map((k) => (k === '+' ? { kind: 'add' as const, old: null, new: nw++, text: 'a' } : k === '-' ? { kind: 'del' as const, old: o++, new: null, text: 'd' } : { kind: 'ctx' as const, old: o++, new: nw++, text: 'c' }));
  return { oldStart, oldLines: o - oldStart, newStart, newLines: nw - newStart, ...(section ? { section } : {}), lines };
};
const view = (files: DiffFile[], toRead?: string[]): DiffView => ({
  project: 'web', repo: 'acme/web', pr: 5, taskId: 1, headSha: 'abc', url: null, files, toRead: toRead ?? files.filter((f) => f.group === 'read').map((f) => f.path), testsFirst: true,
  split: { read: { files: 0, lines: 0 }, covered: { files: 0, lines: 0 }, mechanical: { files: 0, lines: 0 }, total: { files: files.length, lines: 0 } },
});
const note = (f: string, lines?: [number, number], who = 'Reviewer.'): FindingRow => ({ severity: 'Minor', title: 't', rest: '', who, file: f, ...(lines ? { lines } : {}) });

describe('what to read, in words', () => {
  it('says how much is to read', () => {
    assert.equal(readCount({ lines: 444, total: 2218 }), '444 of 2,218 lines');
    assert.equal(readBarText({ lines: 1096, total: 2218 }), 'Read 1,096 of 2,218 lines');
    assert.equal(readCount({ lines: 1, total: 1 }), '1 of 1 line');
  });

  it('splits the bar in three and leaves out a part with no lines', () => {
    assert.deepEqual(barParts({ lines: 444, covered: 635, total: 2218 }), [{ group: 'read', lines: 444 }, { group: 'covered', lines: 635 }, { group: 'mechanical', lines: 1139 }]);
    assert.deepEqual(barParts({ lines: 10, covered: 0, total: 10 }), [{ group: 'read', lines: 10 }]);
    assert.deepEqual(barParts({ lines: 0, covered: 0, total: 0 }), []);
  });

  it('names each group in the legend with its lines, the first one saying "lines"', () => {
    const split = { read: { files: 3, lines: 444 }, covered: { files: 8, lines: 635 }, mechanical: { files: 14, lines: 1139 }, total: { files: 25, lines: 2218 } };
    assert.deepEqual(readLegend(split).map((l) => l.text), ['Read: flagged by reviewers or not proven by a test, 444 lines', 'Covered by tests that failed before, 635', 'Mechanical: tests, docs, styles, 1,139']);
    const none = { ...split, covered: { files: 0, lines: 0 } };
    assert.deepEqual(readLegend(none).map((l) => l.group), ['read', 'mechanical']);
    assert.equal(readLegend({ ...none, read: { files: 0, lines: 0 } })[0].text, 'Mechanical: tests, docs, styles, 1,139 lines');
  });

  it('splits a path and writes line counts as the list shows them', () => {
    assert.deepEqual(splitPath('src/lib/accounts.ts'), ['src/lib/', 'accounts.ts']);
    assert.deepEqual(splitPath('README.md'), ['', 'README.md']);
    assert.deepEqual(lineCounts({ additions: 211, deletions: 0 }), { added: '+211', removed: null });
    assert.deepEqual(lineCounts({ additions: 1108, deletions: 13 }), { added: '+1,108', removed: '−13' });
    assert.deepEqual(lineCounts({ additions: 0, deletions: 4 }), { added: null, removed: '−4' });
    assert.deepEqual(lineCounts({ additions: 0, deletions: 0 }), { added: '+0', removed: null });
  });
});

describe('the file list of the Changes tab', () => {
  const files = [file('docs/a.md', 'mechanical'), file('src/a.ts', 'read'), file('src/b.ts', 'covered'), file('src/c.ts', 'read', { findings: 2 }), ...Array.from({ length: 9 }, (_, i) => file(`src/t${i}.test.ts`, 'mechanical', i === 8 ? { findings: 1 } : {}))];
  const d = view(files, ['src/c.ts', 'src/a.ts']);

  it('lists what to read first, in the reading order, then covered, then mechanical', () => {
    assert.deepEqual(fileOrder(d).map((f) => f.path).slice(0, 5), ['src/c.ts', 'src/a.ts', 'src/b.ts', 'src/t8.test.ts', 'src/t0.test.ts']);
    // A file to read that the order does not name is not lost.
    assert.deepEqual(fileOrder(view(files, ['src/c.ts'])).map((f) => f.path).slice(0, 2), ['src/c.ts', 'src/a.ts']);
  });

  it('draws each group as a folder tree, folders and files with findings first', () => {
    const d = view([file('docs/a.md', 'read'), file('src/lib/deep/x.ts', 'read'), file('src/lib/deep/y.ts', 'read', { findings: 1 }), file('src/z.ts', 'read'), file('README.md', 'read')], []);
    const rows = fileTree(d)[0].rows.map((r) => `${'  '.repeat(r.depth)}${r.kind === 'dir' ? `${r.name}/` : r.name}`);
    assert.deepEqual(rows, ['src/', '  lib/deep/', '    y.ts', '    x.ts', '  z.ts', 'docs/', '  a.md', 'README.md']);
    assert.deepEqual(fileOrder(d).map((f) => f.path), ['src/lib/deep/y.ts', 'src/lib/deep/x.ts', 'src/z.ts', 'docs/a.md', 'README.md'], 'the arrows step in the order drawn');
  });

  it('folds long skimmable groups, but never the open file or a file with findings', () => {
    const tree = fileTree(d);
    assert.deepEqual(tree.map((g) => [g.group, g.title, g.count, g.files.length, g.more]), [['read', 'Read', 2, 2, 0], ['covered', 'Covered by tests', 1, 1, 0], ['mechanical', 'Mechanical', 10, 5, 5]]);
    assert.equal(tree[2].files[0].path, 'src/t8.test.ts', 'the one with a finding is first');
    assert.equal(fileTree(d, { selected: 'src/t6.test.ts' })[2].files.length, 6);
    assert.deepEqual(fileTree(d, { open: new Set<ReadGroup>(['mechanical']) })[2].more, 0);
    // One file over the limit is shown rather than folded into "1 more".
    const six = view(Array.from({ length: 6 }, (_, i) => file(`a${i}.md`, 'mechanical')));
    assert.deepEqual([fileTree(six)[0].files.length, fileTree(six)[0].more], [6, 0]);
    assert.deepEqual(fileTree(view([])), []);
  });

  it('opens the asked file, else the first to read, and steps through the list without wrapping', () => {
    assert.equal(pickFile(d, 'src/b.ts')!.path, 'src/b.ts');
    assert.equal(pickFile(d, 'gone.ts')!.path, 'src/c.ts');
    assert.equal(pickFile(d, '')!.path, 'src/c.ts');
    assert.equal(pickFile(view([]), ''), null);
    const order = fileOrder(d);
    assert.equal(stepFile(order, 'src/c.ts', 1)!.path, 'src/a.ts');
    assert.equal(stepFile(order, 'src/c.ts', -1)!.path, 'src/c.ts');
    assert.equal(stepFile(order, order.at(-1)!.path, 1)!.path, order.at(-1)!.path);
    assert.equal(stepFile(order, null, 1)!.path, 'src/c.ts');
    assert.equal(stepFile([], 'x', 1), null);
  });
});

describe('a file as rows', () => {
  const f = file('src/a.ts', 'read', { hunks: [hunk(10, 10, ' -++ ', 'function a() {'), hunk(40, 41, ' + ')] });

  it('puts a row for the lines left out above and between hunks', () => {
    const { rows } = diffRows(f);
    assert.deepEqual(rows.map((r) => (r.kind === 'gap' ? `gap ${r.lines} ${r.section ?? ''}`.trim() : `${r.line.kind} ${r.line.old ?? '-'} ${r.line.new ?? '-'}`)), [
      'gap 9 function a() {', 'ctx 10 10', 'del 11 -', 'add - 11', 'add - 12', 'ctx 12 13',
      'gap 27', 'ctx 40 41', 'add - 42', 'ctx 41 43',
    ]);
    assert.equal(gapText(9), '9 unchanged lines');
    assert.equal(gapText(1), '1 unchanged line');
    assert.equal(gapText(1234), '1,234 unchanged lines');
  });

  it('has no gap above a file that starts at its first line, or a new file', () => {
    assert.equal(diffRows(file('n.ts', 'read', { hunks: [hunk(0, 1, '++')] })).rows[0].kind, 'line');
    assert.equal(diffRows(file('n.ts', 'read', { hunks: [hunk(1, 1, ' +')] })).rows[0].kind, 'line');
    assert.deepEqual(diffRows(file('n.ts', 'read')).rows, []);
  });

  it('puts a note under the last line of its range that the diff shows', () => {
    const notes = [note('src/a.ts', [11, 30]), note('src/a.ts', [42, 42]), note('src/a.ts', [42, 42], 'Raised by the challenger.'), note('src/a.ts', [500, 510]), note('src/a.ts'), note('other.ts', [11, 12]), { ...note('x'), file: undefined }];
    const { byLine, top } = placeNotes(f, notes);
    assert.deepEqual([...byLine.keys()], [13, 42]);
    assert.equal(byLine.get(42)!.length, 2);
    assert.deepEqual(top.map((t) => noteWhere(t)), ['Lines 500 to 510, not in this diff', null]);
    const { rows } = diffRows(f, notes);
    assert.deepEqual(rows.filter((r) => r.kind === 'line' && r.notes.length).map((r) => r.kind === 'line' && r.line.new), [13, 42]);
    // A removed line has no new number, so no note lands on it.
    assert.ok(rows.every((r) => r.kind !== 'line' || r.line.kind !== 'del' || r.notes.length === 0));
    assert.equal(noteWhere({ lines: [7, 7] }), 'Line 7, not in this diff');
  });

  it('keeps a note on a renamed file that the finding names by its old path', () => {
    const moved = file('src/new.ts', 'read', { previousPath: 'src/old.ts', hunks: [hunk(1, 1, '+')] });
    assert.equal(placeNotes(moved, [note('src/old.ts', [1, 1])]).byLine.get(1)!.length, 1);
  });

  it('heads a note with who raised it and who agreed', () => {
    assert.equal(noteHeading('Reviewer and challenger agree.'), 'Reviewer, agreed by challenger');
    assert.equal(noteHeading('Reviewer.'), 'Reviewer');
    assert.equal(noteHeading('Raised by the challenger.'), 'Challenger');
    assert.equal(noteHeading('Tests reviewer. Challenger agrees.'), 'Tests reviewer, agreed by challenger');
    assert.equal(noteHeading('Reviewer. The challenger disagrees.'), 'Reviewer, the challenger disagrees');
    assert.equal(noteHeading('@sam on the pull request.'), '@sam on the pull request');
  });
});

describe('when lines are missing', () => {
  it('says why a file shows no lines, or not all of them', () => {
    assert.equal(missingText(file('a.png', 'mechanical', { missing: 'binary' })), 'This is a binary file, so there are no lines to show.');
    assert.equal(missingText(file('a.ts', 'read', { missing: 'too_large' })), 'This file is too large to show here.');
    assert.equal(missingText(file('a.ts', 'read', { missing: 'not_read' })), null);
    assert.equal(missingText(file('a.ts', 'read', { cut: 1200, hunks: [hunk(0, 1, '+++')] })), 'Only the first 3 lines are shown. 1,200 more are left out.');
    assert.equal(missingText(file('b.ts', 'mechanical', { status: 'renamed', previousPath: 'a.ts' })), 'Renamed from a.ts. No line changed.');
    assert.equal(missingText(file('b.sh', 'read')), 'No line changed.');
    assert.equal(missingText(file('a.ts', 'read', { hunks: [hunk(1, 1, '+')] })), null);
  });

  it('says in plain words that the diff could not be read', () => {
    assert.equal(diffErrorText('unreachable'), 'Masna could not get the diff from GitHub just now.');
    assert.equal(diffErrorText('too_large'), 'This change is too large for GitHub to give as one diff.');
    assert.equal(diffErrorText(undefined), null);
  });
});

describe('viewed files', () => {
  it('are kept per pull request and commit', () => {
    assert.equal(viewedKey('web', 5, 'abc'), 'sf:viewed:web#5@abc');
    assert.notEqual(viewedKey('web', 5, 'abc'), viewedKey('web', 5, 'abd'));
    assert.equal(viewedKey('web', 5, null), 'sf:viewed:web#5@');
  });

  it('read back as a list of paths, whatever was stored', () => {
    assert.deepEqual(readViewed('["a.ts","b.ts"]'), ['a.ts', 'b.ts']);
    assert.deepEqual(readViewed('["a.ts",3,null]'), ['a.ts']);
    for (const bad of [null, '', '{', '{"a":1}', '"a.ts"']) assert.deepEqual(readViewed(bad), []);
  });

  it('tick and untick one file, and count what is ticked', () => {
    assert.deepEqual(setViewed(['a.ts'], 'b.ts', true), ['a.ts', 'b.ts']);
    assert.deepEqual(setViewed(['a.ts', 'b.ts'], 'b.ts', true), ['a.ts', 'b.ts']);
    assert.deepEqual(setViewed(['a.ts', 'b.ts'], 'a.ts', false), ['b.ts']);
    assert.equal(viewedCount([{ path: 'a.ts' }, { path: 'b.ts' }], ['a.ts', 'gone.ts']), '1 of 2 viewed');
    assert.equal(viewedCount([{ path: 'a.ts' }], []), null);
  });
});

describe('diffStamp', () => {
  it('is the same for the same answer and differs when anything shown changes', () => {
    const a = view([file('a.ts', 'read', { hunks: [hunk(1, 1, '+')] })]);
    assert.equal(diffStamp(a), diffStamp(JSON.parse(JSON.stringify(a))));
    assert.notEqual(diffStamp(a), diffStamp({ ...a, headSha: 'new' }));
    assert.notEqual(diffStamp(a), diffStamp({ ...a, error: 'unreachable' }));
    assert.notEqual(diffStamp(a), diffStamp(view([file('a.ts', 'read', { findings: 1, hunks: [hunk(1, 1, '+')] })])));
    assert.notEqual(diffStamp(a), diffStamp(view([file('a.ts', 'read')])));
  });
});

describe('the Inbox row', () => {
  it('carries what to read of a waiting pull request, from the tasks list', () => {
    const task = { id: 17, project: 'web', title: 'T', state: 'pr_open', prNumber: 31, updatedAt: '2026-12-25T10:00:00Z', createdAt: '2026-12-25T09:00:00Z', changes: { files: 25, additions: 2077, deletions: 141 }, read: { lines: 1096, covered: 72, total: 2218 } };
    const src = { project: 'web', tasks: [task], view: { items: [{ id: 'pr:31', kind: 'pr', stage: 'gate', signal: 'needs_person', title: 'T', subtitle: '', pr: 31, updatedAt: '2026-12-25T10:00:00Z' }], agents: [] } };
    const row = inboxOrder(inboxOf([src as never], Date.parse('2026-12-25T10:05:00Z')))[0];
    assert.deepEqual([row.task, row.size, row.read], [17, '25 files', { lines: 1096, covered: 72, total: 2218 }]);
    const none = inboxOrder(inboxOf([{ ...src, tasks: [{ ...task, read: undefined }] } as never], Date.parse('2026-12-25T10:05:00Z')))[0];
    assert.equal(none.read, undefined);
  });
});

describe('the Review tab when there is no split to draw', () => {
  const split = (files: number) => ({ split: { read: { files, lines: 9 }, covered: { files: 0, lines: 0 }, mechanical: { files: 0, lines: 0 }, total: { files, lines: 9 } } });

  it('says nothing when the split can be drawn, or the task has no pull request', () => {
    assert.equal(readingNote({ hasPr: true, diff: split(3), error: null }), null);
    assert.equal(readingNote({ hasPr: true, diff: { ...split(3), error: 'unreachable' }, error: null }), null, 'the gate’s record still gives the split');
    assert.equal(readingNote({ hasPr: true, diff: split(3), error: 'a later refresh failed' }), null);
    assert.equal(readingNote({ hasPr: false, diff: null, error: null }), null);
  });

  it('says in one line that the diff is loading, could not be loaded, or holds no files', () => {
    assert.deepEqual(readingNote({ hasPr: true, diff: null, error: null }), { text: 'Reading the change…', loading: true });
    assert.deepEqual(readingNote({ hasPr: true, diff: null, error: 'HTTP 502' }), { text: 'The diff could not be loaded just now, so there is no reading split to show.' });
    assert.deepEqual(readingNote({ hasPr: true, diff: { ...split(0), error: 'unreachable' }, error: null }), { text: 'Masna could not get the diff from GitHub just now. There is no reading split to show.' });
    assert.match(readingNote({ hasPr: true, diff: split(0), error: null })!.text, /has not read this pull request’s files yet/);
  });
});

describe('the file list and the unchanged lines', () => {
  const file = (path: string, findings = 0) => ({ path, findings, group: 'read' }) as any;

  it('hides what is inside a closed folder, and narrows to typed words or findings', () => {
    const rows = treeRows([file('src/a/one.ts'), file('src/a/two.ts'), file('src/b/three.ts'), file('readme.md')]);
    assert.deepEqual(openRows(rows, (p) => p === 'src/a/').map((r) => r.name), ['src', 'a', 'b', 'three.ts', 'readme.md']);
    const d = { files: [file('src/a/one.ts', 1), file('src/b/two.ts')], toRead: [] };
    assert.deepEqual(filterDiff(d, 'b two', false).files.map((f) => f.path), ['src/b/two.ts']);
    assert.deepEqual(filterDiff(d, '', true).files.map((f) => f.path), ['src/a/one.ts']);
    assert.equal(filterDiff(d, ' ', false), d);
  });

  it('finds the next file not viewed, going round to the top', () => {
    const order = [file('a'), file('b'), file('c')];
    assert.equal(nextUnviewed(order, 'b', ['c'])!.path, 'a');
    assert.equal(nextUnviewed(order, 'b', ['a', 'c']), null);
  });

  it('fills an opened gap from the file, with both line numbers, and joins the hunks', () => {
    const lines = Array.from({ length: 9 }, (_, i) => `line ${i + 1}`);
    const hunks = [
      { oldStart: 3, oldLines: 1, newStart: 3, newLines: 2, lines: [{ kind: 'ctx', old: 3, new: 3, text: 'line 3' }, { kind: 'add', old: null, new: 4, text: 'line 4' }] },
      { oldStart: 6, oldLines: 1, newStart: 7, newLines: 1, lines: [{ kind: 'ctx', old: 6, new: 7, text: 'line 7' }] },
    ] as any;
    const [only, ...rest] = fillGaps(hunks, lines, new Set([3, 7, TAIL]));
    assert.equal(rest.length, 0);
    assert.deepEqual(only.lines.map((l) => [l.old, l.new]), [[1, 1], [2, 2], [3, 3], [null, 4], [4, 5], [5, 6], [6, 7], [7, 8], [8, 9]]);
    assert.deepEqual([only.oldStart, only.oldLines, only.newStart, only.newLines], [1, 8, 1, 9]);
    assert.equal(tailLines(hunks, 9), 2);
    assert.equal(fillGaps(hunks, lines, new Set()).length, 2);
  });
});

describe('files by risk', () => {
  const risk = (level: 'high' | 'medium' | 'low', noRule?: true) => ({ level, why: 'w', ...(noRule ? { noRule } : {}) });
  const d = view([
    file('a.ts', 'read', { risk: risk('medium') }),
    file('b.ts', 'read', { risk: risk('high', true) }),
    file('c.ts', 'read', { risk: risk('high') }),
    file('d.md', 'mechanical', { risk: risk('low') }),
    file('e.sql', 'mechanical', { risk: risk('high') }),
  ]);

  it('puts the highest risk first in each group', () => {
    assert.deepEqual(fileOrder(d).map((f) => f.path), ['c.ts', 'b.ts', 'a.ts', 'e.sql', 'd.md']);
  });

  it('can group the list by risk instead', () => {
    assert.deepEqual(fileTree(d, { by: 'risk' }).map((g) => [g.title, g.files.map((f) => f.path)]), [
      ['High risk', ['c.ts', 'e.sql']],
      ['No rule covers', ['b.ts']],
      ['Medium', ['a.ts']],
      ['Low', ['d.md']],
    ]);
    assert.deepEqual(fileOrder(d, 'risk').map((f) => f.path), ['c.ts', 'e.sql', 'b.ts', 'a.ts', 'd.md']);
  });

  it('can narrow to the high ones, those with no rule among them', () => {
    assert.deepEqual(filterDiff(d, '', false, true).files.map((f) => f.path), ['b.ts', 'c.ts', 'e.sql']);
  });
});
