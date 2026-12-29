// A pull request's diff for the dashboard, with the reading split. Read-only.
//
// The diff comes from GitHub through the project's own read client (the same one the gate reads
// the pull request with), because that is the one source that is there for an open task, a merged
// task and a pull request no task opened. A task's working copy on disk is not used: agents can
// write to it, it is a shallow clone that is reset between steps and thrown away when a plan is
// redone, and it does not exist at all for pull requests Masna did not open.
//
// The file list and the split do not need the diff: they come from what the gate recorded. So when
// GitHub cannot be reached the answer still lists the files in their groups, and says the lines
// could not be read.

import type { StoredDecision } from '../ledger.ts';
import { ProofStore, type Proof } from '../proof/store.ts';
import type { FactoryService } from '../service.ts';
import type { ProjectConfig } from '../config.ts';
import { TaskStore } from '../tasks/store.ts';
import { diffSnapshotKey, parseSnapshot, type DiffSnapshot } from '../tasks/diff-snapshot.ts';
import { dismissedKey, findingKey, type Dismissed } from '../tasks/asks.ts';
import { emptyTestState, type TestState } from '../tasks/test-lock.ts';
import type { Task } from '../tasks/types.ts';
import type { ChangedFile } from '../types.ts';
import { splitReading, type ReadingInput } from './reading.ts';
import type { DiffFile, DiffHunk, DiffLine, DiffView } from './types.ts';
import type { ApiDeps } from './views.ts';

/** The most of GitHub's diff that is read. */
export const MAX_DIFF_BYTES = 4 * 1024 * 1024;
/** The most lines of one file that are sent; the rest is counted in `cut`. */
export const MAX_FILE_LINES = 3000;
/** The most lines of all files together; files after that come without their lines. */
export const MAX_TOTAL_LINES = 20_000;

export interface ParsedFile {
  path: string;
  previousPath?: string;
  status: DiffFile['status'];
  additions: number;
  deletions: number;
  binary: boolean;
  hunks: DiffHunk[];
  /** Lines left out of `hunks` by the per-file cap. */
  cut: number;
  /** All of its lines were left out by the cap on the whole diff, or the diff ended inside it. */
  dropped: boolean;
}

/** Git writes a path with unusual bytes in double quotes, with C escapes and octal bytes. */
function unquote(s: string): string {
  if (!(s.startsWith('"') && s.endsWith('"') && s.length >= 2)) return s;
  const bytes: number[] = [];
  const body = s.slice(1, -1);
  const simple: Record<string, number> = { n: 10, t: 9, r: 13, '"': 34, '\\': 92, a: 7, b: 8, f: 12, v: 11 };
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c !== '\\') {
      bytes.push(...Buffer.from(c, 'utf8'));
      continue;
    }
    const oct = /^[0-7]{3}/.exec(body.slice(i + 1));
    if (oct) {
      bytes.push(parseInt(oct[0], 8));
      i += 3;
    } else if (body[i + 1] in simple) bytes.push(simple[body[++i]]);
    else bytes.push(92);
  }
  return Buffer.from(bytes).toString('utf8');
}

/** The path on a `--- a/x` or `+++ b/x` line; null for /dev/null. */
function sidePath(rest: string): string | null {
  // Git ends an unquoted path that has a space with a tab.
  const raw = unquote(rest.replace(/\t$/, ''));
  if (raw === '/dev/null') return null;
  return raw.replace(/^[ab]\//, '');
}

/** Both paths of a `diff --git a/x b/y` line, for files that have no ---/+++ lines (binary, mode change, empty). */
function gitLinePaths(rest: string): { from: string; to: string } | null {
  if (rest.startsWith('"')) {
    const m = /^("(?:[^"\\]|\\.)*") ("(?:[^"\\]|\\.)*"|\S.*)$/.exec(rest);
    return m ? { from: unquote(m[1]).replace(/^a\//, ''), to: unquote(m[2]).replace(/^b\//, '') } : null;
  }
  const same = /^a\/(.+) b\/\1$/.exec(rest);
  if (same) return { from: same[1], to: same[1] };
  const at = rest.indexOf(' b/');
  const quoted = rest.indexOf(' "b/');
  if (quoted >= 0) return { from: rest.slice(2, quoted), to: unquote(rest.slice(quoted + 1)).replace(/^b\//, '') };
  return at >= 0 ? { from: rest.slice(2, at), to: rest.slice(at + 3) } : null;
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/;

/**
 * Reads a unified diff as git writes it (the format GitHub gives for a pull request): one entry
 * per file, with its hunks and each line's old and new number. Lines are counted by the hunk
 * headers, so a removed line that itself starts with "-- " is never taken for a file header.
 * `truncated` says the text was cut at a byte limit: the file it ends in is then marked dropped.
 */
export function parseUnifiedDiff(text: string, opts: { truncated?: boolean; maxFileLines?: number; maxTotalLines?: number } = {}): { files: ParsedFile[]; capped: boolean } {
  const maxFile = opts.maxFileLines ?? MAX_FILE_LINES;
  const maxTotal = opts.maxTotalLines ?? MAX_TOTAL_LINES;
  const lines = text.split('\n');
  const files: ParsedFile[] = [];
  let total = 0;
  let capped = false;
  let i = 0;
  while (i < lines.length && !lines[i].startsWith('diff --git ')) i++;
  while (i < lines.length) {
    const named = gitLinePaths(lines[i].slice('diff --git '.length).replace(/\r$/, ''));
    i++;
    let from: string | null = named?.from ?? null;
    let to: string | null = named?.to ?? null;
    let status: DiffFile['status'] = 'modified';
    let renameFrom: string | undefined;
    let binary = false;
    const f: ParsedFile = { path: '', status, additions: 0, deletions: 0, binary: false, hunks: [], cut: 0, dropped: false };
    let shown = 0;
    for (; i < lines.length && !lines[i].startsWith('diff --git '); i++) {
      const line = lines[i].replace(/\r$/, '');
      const hunk = HUNK.exec(line);
      if (!hunk) {
        if (line.startsWith('new file mode')) status = 'added';
        else if (line.startsWith('deleted file mode')) status = 'removed';
        else if (line.startsWith('rename from ')) {
          status = 'renamed';
          renameFrom = unquote(line.slice(12));
        } else if (line.startsWith('rename to ')) {
          status = 'renamed';
          to = unquote(line.slice(10));
        }
        else if (line.startsWith('--- ')) from = sidePath(line.slice(4)) ?? from;
        else if (line.startsWith('+++ ')) to = sidePath(line.slice(4)) ?? to;
        else if (line.startsWith('Binary files ') || line === 'GIT binary patch') binary = true;
        continue;
      }
      let oldNo = Number(hunk[1]);
      let newNo = Number(hunk[3]);
      const h: DiffHunk = { oldStart: oldNo, oldLines: hunk[2] === undefined ? 1 : Number(hunk[2]), newStart: newNo, newLines: hunk[4] === undefined ? 1 : Number(hunk[4]), ...(hunk[5] ? { section: hunk[5] } : {}), lines: [] };
      let oldLeft = h.oldLines;
      let newLeft = h.newLines;
      let last: DiffLine | null = null;
      // `lastKept` is false when the line before a "no newline" mark was left out by the cap.
      let lastKept = false;
      while (i + 1 < lines.length && (oldLeft > 0 || newLeft > 0 || lines[i + 1].startsWith('\\'))) {
        const raw = lines[i + 1];
        const mark = raw[0];
        if (mark === '\\') {
          if (last && lastKept) last.noNewline = true;
          i++;
          continue;
        }
        // The end of the text inside a hunk: a diff cut at the byte limit.
        if (i + 2 === lines.length && raw === '' && opts.truncated) break;
        const body = raw.slice(1).replace(/\r$/, '');
        let l: DiffLine;
        if (mark === '+') {
          l = { kind: 'add', old: null, new: newNo++, text: body };
          newLeft--;
          f.additions++;
        } else if (mark === '-') {
          l = { kind: 'del', old: oldNo++, new: null, text: body };
          oldLeft--;
          f.deletions++;
        } else if (mark === ' ' || raw === '') {
          // Some tools drop the single space of an empty context line.
          l = { kind: 'ctx', old: oldNo++, new: newNo++, text: body };
          oldLeft--;
          newLeft--;
        } else break; // not a hunk line: the header's counts were wrong, so stop here rather than guess
        i++;
        last = l;
        lastKept = shown < maxFile && total < maxTotal;
        if (lastKept) {
          h.lines.push(l);
          shown++;
          total++;
        } else f.cut++;
      }
      if (h.lines.length) f.hunks.push(h);
    }
    f.path = to ?? from ?? '';
    f.status = status;
    f.binary = binary;
    const before = renameFrom ?? (from && to && from !== to ? from : undefined);
    if (status === 'renamed' && before) f.previousPath = before;
    if (f.cut > 0) {
      capped = true;
      // Nothing of it fitted under the cap on the whole diff.
      if (!f.hunks.length) f.dropped = true;
    }
    if (f.path) files.push(f);
  }
  if (opts.truncated && files.length) {
    const end = files[files.length - 1];
    end.dropped = true;
    end.hunks = [];
    capped = true;
  }
  return { files, capped };
}

type Read = { ok: true; files: ParsedFile[]; capped: boolean; complete: boolean } | { ok: false; error: NonNullable<DiffView['error']> };

interface Kept {
  at: number;
  /** Whether a commit names it: a diff for a known commit never changes. */
  pinned: boolean;
  read: Promise<Read>;
}

const KEEP_PINNED_MS = 60 * 60_000;
const KEEP_OTHER_MS = 30_000;
const KEEP_MOST = 24;
const READ_TIMEOUT_MS = 15_000;
// Per service, so one process's tests (and two factories in one process) never share diffs.
const caches = new WeakMap<FactoryService, Map<string, Kept>>();

/**
 * The parsed diff of a pull request at a commit. Kept by commit, so opening the page, its live
 * refreshes and the next tab do not ask GitHub again; a failure is kept for half a minute, so a
 * GitHub that is down is not asked on every refresh either.
 */
export function readDiff(service: FactoryService, p: ProjectConfig, pr: number, head: string | null, now = Date.now(), timeoutMs = READ_TIMEOUT_MS): Promise<Read> {
  let cache = caches.get(service);
  if (!cache) caches.set(service, (cache = new Map()));
  const key = `${p.id}#${pr}@${head ?? ''}`;
  const hit = cache.get(key);
  let kept = hit && now - hit.at < (hit.pinned ? KEEP_PINNED_MS : KEEP_OTHER_MS) ? hit : null;
  if (!kept) {
    const entry: Kept = { at: now, pinned: Boolean(head), read: Promise.resolve<Read>({ ok: false, error: 'unreachable' }) };
    entry.read = (async (): Promise<Read> => {
      try {
        const got = await service.hostOf(p).getDiff(pr, MAX_DIFF_BYTES);
        const parsed = parseUnifiedDiff(got.diff, { truncated: got.truncated });
        return { ok: true, files: parsed.files, capped: parsed.capped, complete: !got.truncated };
      } catch (e) {
        // A failure is only worth keeping for a short while, whatever commit it was for.
        entry.pinned = false;
        // GitHub answers 406 when a diff is over its own limits (20,000 lines or 300 files).
        return { ok: false, error: /\b406\b/.test((e as Error).message) ? 'too_large' : 'unreachable' };
      }
    })();
    cache.delete(key);
    cache.set(key, entry);
    // The oldest entries go first: a Map keeps the order things were put in.
    for (const k of cache.keys()) {
      if (cache.size <= KEEP_MOST) break;
      cache.delete(k);
    }
    kept = entry;
  }
  // A GitHub that hangs must not hang the page: answer "unreachable" and let the read finish for the next ask.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<Read>((resolve) => {
    timer = setTimeout(() => resolve({ ok: false, error: 'unreachable' }), timeoutMs);
    timer.unref?.();
  });
  return Promise.race([kept.read, late]).finally(() => clearTimeout(timer));
}

/** The key the pipeline keeps a task's locked tests under (tasks/pipeline.ts, testState). */
export const testLockKey = (taskId: number): string => `test_lock:${taskId}`;

/** What the split needs to know about a task's tests written first; null when the task had none. */
export function testsForReading(state: TestState | null, proof: Proof | null, head: string | null): ReadingInput['tests'] {
  if (!state || state.phase !== 'locked') return null;
  const locked = [...Object.keys(state.files), ...Object.keys(state.hidden)];
  if (!locked.length) return null;
  return {
    locked,
    failedBefore: state.red === 'failed',
    // The run must be of the very commit the pull request is at; a later push is not proven by an older run.
    passNow: Boolean(proof?.receipt?.ok && proof.commit && head && proof.commit === head),
  };
}

/** Everything the split reads for one pull request, from the stores. */
export async function readingInput(d: ApiDeps, p: ProjectConfig, files: ChangedFile[], dec: StoredDecision | null, task: Task | null): Promise<ReadingInput> {
  const store = d.service.tasks?.store ?? new TaskStore(d.service.ledger);
  let state: TestState | null = null;
  let proof: Proof | null = null;
  if (task) {
    const saved = await store.getCursor(testLockKey(task.id));
    state = saved ? { ...emptyTestState(), ...JSON.parse(saved) } : null;
    if (state?.phase === 'locked') proof = await new ProofStore(d.service.ledger.db).latest(task.id);
  }
  // What the person set aside is no longer open: it neither counts on a file nor makes it one to read.
  const aside = new Set<string>(task ? (JSON.parse((await store.getCursor(dismissedKey(task.id))) || '[]') as Dismissed[]).map((x) => x.key) : []);
  return {
    files,
    findings: (task?.findings ?? []).filter((f) => !aside.has(findingKey(f))),
    tripwires: dec?.tripwires ?? [],
    tests: testsForReading(state, proof, dec?.headSha ?? null),
    instructions: [p.policyPath],
  };
}

const STATUSES = new Set(['added', 'modified', 'removed', 'renamed']);
const statusOf = (s: string): DiffFile['status'] => (STATUSES.has(s) ? (s as DiffFile['status']) : 'modified');

async function build(d: ApiDeps, p: ProjectConfig, pr: number | null, task: Task | null, dec: StoredDecision | null, saved?: DiffSnapshot): Promise<DiffView> {
  const recorded = dec ? ((await d.service.ledger.decisionFacts(dec.id))?.files ?? []) : [];
  const read = saved ? readSaved(saved) : await readDiff(d.service, p, pr!, dec?.headSha ?? null, (d.now ?? Date.now)());
  // The list: the diff's own files when it was read, then whatever the gate recorded that the diff
  // (cut at the byte limit) did not reach. With no diff, the gate's record alone.
  const parsed = read.ok ? read.files : [];
  const seen = new Set(parsed.map((f) => f.path));
  const rest = recorded.filter((f) => !seen.has(f.path));
  const facts = new Map(recorded.map((f) => [f.path, f]));
  const list: ChangedFile[] = [
    ...parsed.map((f) => {
      // A file whose lines were not all read keeps the counts the gate recorded.
      const known = f.dropped || f.binary ? facts.get(f.path) : undefined;
      return { path: f.path, previousPath: f.previousPath, status: f.status, additions: known?.additions ?? f.additions, deletions: known?.deletions ?? f.deletions };
    }),
    ...rest.map((f) => ({ ...f, status: statusOf(f.status), previousPath: f.status === 'renamed' ? f.previousPath : undefined })),
  ];
  const input = await readingInput(d, p, list, dec, task);
  const { files: groups, split, toRead } = splitReading(input);
  const byPath = new Map(parsed.map((f) => [f.path, f]));
  const files: DiffFile[] = list.map((f, i) => {
    const g = groups[i];
    const body = byPath.get(f.path);
    const missing: DiffFile['missing'] | undefined = !body ? (read.ok ? 'too_large' : 'not_read') : body.binary ? 'binary' : body.dropped ? 'too_large' : undefined;
    return {
      path: f.path,
      ...(f.previousPath ? { previousPath: f.previousPath } : {}),
      status: statusOf(f.status),
      additions: f.additions,
      deletions: f.deletions,
      group: g.group,
      reason: g.reason,
      findings: g.findings,
      hunks: body && !body.dropped ? body.hunks : [],
      ...(missing ? { missing } : {}),
      ...(body && body.cut > 0 && !body.dropped ? { cut: body.cut } : {}),
    };
  });
  const url = dec?.url ?? task?.prUrl ?? null;
  return {
    project: p.id,
    repo: p.repo,
    pr,
    taskId: task?.id ?? null,
    ...(saved ? { unpushed: saved.at } : {}),
    headSha: dec?.headSha ?? null,
    url: url && /^https?:\/\//i.test(url) ? url : null,
    files,
    split,
    toRead,
    testsFirst: Boolean(input.tests),
    ...(read.ok && (read.capped || !read.complete || rest.length > 0) ? { capped: true as const } : {}),
    ...(read.ok ? {} : { error: read.error }),
  };
}

/** The diff of a pull request the gate has judged; null when Masna does not know the pull request. */
export async function prDiff(d: ApiDeps, project: string, pr: number): Promise<DiffView | null> {
  const p = d.service.project(project);
  if (!p) return null;
  const dec = (await d.service.ledger.decisionHistory(p.id, pr))[0] ?? null;
  if (!dec) return null;
  const store = d.service.tasks?.store ?? new TaskStore(d.service.ledger);
  const task = (await store.list(p.id)).find((t) => t.prNumber === pr) ?? null;
  return build(d, p, pr, task, dec);
}

function readSaved(saved: DiffSnapshot): Read {
  const parsed = parseUnifiedDiff(saved.patch, { truncated: saved.truncated });
  return { ok: true, files: parsed.files, capped: parsed.capped, complete: !saved.truncated };
}

const storeOf = (d: ApiDeps): TaskStore => d.service.tasks?.store ?? new TaskStore(d.service.ledger);

/** A task's change: its pull request's diff, else the copy saved before its last review; null when there is neither. */
export async function taskDiff(d: ApiDeps, id: number): Promise<DiffView | null> {
  const store = storeOf(d);
  const task = await store.get(id);
  const p = task ? d.service.project(task.project) : undefined;
  if (!task || !p) return null;
  if (!task.prNumber) {
    const saved = parseSnapshot(await store.getCursor(diffSnapshotKey(task.id)));
    return saved ? build(d, p, null, task, null, saved) : null;
  }
  const dec = (await d.service.ledger.decisionHistory(p.id, task.prNumber))[0] ?? null;
  return build(d, p, task.prNumber, task, dec);
}

/** The most lines of one file sent to show around its changes. */
const MAX_WHOLE_FILE = 20_000;

/** Every line of a changed file as it is now, to show the unchanged ones; only for a file the diff names. */
async function linesAt(d: ApiDeps, p: ProjectConfig, pr: number, path: string): Promise<{ lines: string[] } | null> {
  const dec = (await d.service.ledger.decisionHistory(p.id, pr))[0] ?? null;
  if (!dec?.headSha) return null;
  const read = await readDiff(d.service, p, pr, dec.headSha, (d.now ?? Date.now)());
  if (!read.ok || !read.files.some((f) => f.path === path && !f.binary && f.status !== 'removed')) return null;
  const text = await d.service.hostOf(p).readFile(dec.headSha, path).catch(() => null);
  // GitHub gives no content for a file over 1 MB.
  if (!text) return null;
  return { lines: text.replace(/\n$/, '').split('\n').slice(0, MAX_WHOLE_FILE).map((l) => l.replace(/\r$/, '')) };
}

export async function prFileLines(d: ApiDeps, project: string, pr: number, path: string): Promise<{ lines: string[] } | null> {
  const p = d.service.project(project);
  return p ? linesAt(d, p, pr, path) : null;
}

export async function taskFileLines(d: ApiDeps, id: number, path: string): Promise<{ lines: string[] } | null> {
  const store = storeOf(d);
  const task = await store.get(id);
  const p = task ? d.service.project(task.project) : undefined;
  if (!task || !p) return null;
  if (task.prNumber) return linesAt(d, p, task.prNumber, path);
  const full = parseSnapshot(await store.getCursor(diffSnapshotKey(task.id)))?.full;
  if (!full) return null;
  const file = parseUnifiedDiff(full, { maxFileLines: MAX_WHOLE_FILE, maxTotalLines: Infinity }).files.find((f) => f.path === path && !f.binary && f.status !== 'removed');
  return file ? { lines: file.hunks.flatMap((h) => h.lines).flatMap((l) => (l.new === null ? [] : [l.text])) } : null;
}
