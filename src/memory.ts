// Shared memory: short notes about a repo that earlier tasks learned. Every agent run is given the
// notes that match the files at hand: those in .masna/memory.md on the default branch, with the changes
// Masna keeps in its own storage laid over them.
//
// By default a learned note applies at once and you can undo it; one that came out of another person's
// comment waits for your yes. With the workflow's memory_pr, Masna writes the file instead, only through
// one pull request of its own (branch masna/memory), rebuilt from the default branch so it never
// conflicts, and merging it is the approval. Either way a note you undo or delete does not come back.

import fs from 'node:fs';
import path from 'node:path';

import type { ProjectConfig } from './config.ts';
import type { FilePrClient, EnforceClient } from './hosts/github-enforce.ts';
import type { GitHost } from './hosts/host.ts';
import { MEMORY_BRANCH, MEMORY_FILE } from './names.ts';
import { matches } from './policy.ts';

/** The file stays small: a new note at the limit has to replace a weaker one. */
export const MAX_NOTES = 40;
export const MAX_NOTE_CHARS = 200;
/** Lines you write by hand can be longer and more numerous; agents get at most this much of the file. */
export const MAX_MEMORY = 10_000;

const EVERYWHERE = 'Everywhere';
const HEADER = `# Masna memory
Notes from earlier tasks, given to Masna's agents. Masna adds to this file through its own pull
request. You can edit or delete any line, and a deleted line does not come back.
`;
const NOTE_RE = /^\s*-\s*\[(m\d+)\]\s*(.*?)(?:\s+\(([^()]*)\))?\s*$/;

/** What a task showed that may be worth remembering. */
export interface Signal {
  kind: 'plan' | 'comment' | 'review' | 'ci';
  text: string;
  /** Another person's words: their login. */
  by?: string;
  /** A comment you wrote. One without this or \`by\` is from before Masna noted it, and counts as another's. */
  yours?: boolean;
}

export interface Note {
  id: string;
  text: string;
}

export type MemoryOp =
  | { op: 'add'; id: string; paths: string | null; text: string; source: string }
  | { op: 'update'; id: string; text: string; source: string }
  | { op: 'remove'; id: string };

/** What an agent asked to change. `from` is the number of the signal the note came from. */
export interface Lessons {
  add: { paths: string | null; text: string; from: number }[];
  update: { id: string; text: string; from: number }[];
  remove: string[];
}

/** What Masna remembers between tasks about one project's memory file. */
export interface MemoryState {
  next: number;
  /** Changes not on the default branch yet. */
  pending: MemoryOp[];
  /** The open memory PR: what it holds and the file it was built from. */
  pr: { number: number; url: string; ops: MemoryOp[]; written: string; base: string } | null;
  /** Notes that were on the default branch at the last look. */
  seen: Note[];
  /** Notes you deleted or turned down, so they are not suggested again. */
  rejected: string[];
  /** What Masna changed in its own storage, oldest first. */
  log?: MemoryChange[];
}

export interface MemoryChange {
  id: string;
  at: string;
  taskId: number;
  op: MemoryOp;
  /** The note an update replaced or a removal took out. */
  was?: string;
  status: 'applied' | 'waiting' | 'undone' | 'dismissed';
  /** Whose comment it came out of, when not yours. */
  by?: string;
  /** You saw it and kept it: no longer listed. */
  seen?: boolean;
}

export type MemoryAction = 'undo' | 'keep' | 'add' | 'dismiss';

/** The notes agents get: the repo's file with Masna's own applied changes over it; null when there are none. */
export function effectiveMemory(repo: string | null, state: Partial<MemoryState>): string | null {
  let text = repo ?? '';
  let changed = false;
  for (const c of state.log ?? []) {
    // A change to a line you have since edited is out of date: yours stands.
    if (c.status !== 'applied' || (c.was !== undefined && notes(text).find((n) => n.id === c.op.id)?.text !== c.was)) continue;
    const r = applyOps(text, [c.op]);
    if (r.applied.length) (text = r.text), (changed = true);
  }
  if (!changed) return repo;
  return notes(text).length || repo ? text.trim() : null;
}

/** Records what a task taught. Removals and notes out of another person's words wait for your yes. */
export function record(state: MemoryState, current: string, ops: MemoryOp[], o: { taskId: number; at: string; by: (op: MemoryOp) => string | undefined }): MemoryState {
  let text = current;
  let count = state.log?.length ?? 0;
  const added: MemoryChange[] = [];
  for (const op of ops) {
    const was = op.op === 'add' ? undefined : notes(text).find((n) => n.id === op.id)?.text;
    // What would change nothing (no room left, a note that is gone) is not listed as learned.
    const r = applyOps(text, [op]);
    if (!r.applied.length) continue;
    const by = o.by(op);
    if (!by) text = r.text;
    added.push({ id: `c${++count}`, at: o.at, taskId: o.taskId, op, ...(was ? { was } : {}), status: by ? 'waiting' : 'applied', ...(by ? { by } : {}) });
  }
  return { ...state, log: [...(state.log ?? []), ...added] };
}

/** Your answer to one change; null when there is no such change or the answer does not fit it. */
export function actOn(state: MemoryState, id: string, action: MemoryAction): MemoryState | null {
  const c = state.log?.find((x) => x.id === id);
  if (!c) return null;
  const fits = action === 'undo' || action === 'keep' ? c.status === 'applied' : c.status === 'waiting';
  if (!fits) return null;
  const next: MemoryChange = action === 'keep' ? { ...c, seen: true } : { ...c, status: action === 'undo' ? 'undone' : action === 'add' ? 'applied' : 'dismissed', ...(action === 'add' ? { seen: true } : {}) };
  const turnedDown = (action === 'undo' || action === 'dismiss') && c.op.op !== 'remove';
  return {
    ...state,
    log: state.log!.map((x) => (x.id === id ? next : x)),
    ...(turnedDown ? { rejected: [...state.rejected, (c.op as { text: string }).text].slice(-200) } : {}),
  };
}

export const emptyState = (): MemoryState => ({ next: 1, pending: [], pr: null, seen: [], rejected: [] });

export type MemoryPrClient = FilePrClient & Pick<EnforceClient, 'closePullRequest'>;

export function notes(text: string): Note[] {
  return text.split('\n').flatMap((l) => {
    const m = NOTE_RE.exec(l);
    return m ? [{ id: m[1], text: m[2] }] : [];
  });
}

/** The file on the default branch; null when the repo has none. Throws when GitHub cannot be asked. */
export async function readMemory(p: ProjectConfig, host: GitHost): Promise<{ text: string; branch: string } | null> {
  const branch = await host.getDefaultBranch();
  const text = (await host.readFile(branch, MEMORY_FILE))?.trim();
  return text ? { text, branch } : null;
}

/** The lines for these files: everywhere's, and those under a heading that matches one of them. All, when the files are not known yet. */
export function selectNotes(text: string, files: string[]): string {
  const out: string[] = [];
  let heading: string | null = null;
  let shown = true;
  let wrote: string | null = null;
  for (const line of text.split('\n')) {
    const h = /^##\s+(.+?)\s*$/.exec(line);
    if (h) {
      heading = h[1];
      const glob = heading.replace(/`/g, '');
      const globs = [glob, `${glob.replace(/\/+$/, '')}/**`];
      shown = glob === EVERYWHERE || !files.length || files.some((f) => matches(globs, f));
      continue;
    }
    if (!shown || !/^\s*[-*]\s/.test(line)) continue;
    if (heading && wrote !== heading) {
      out.push(`## ${heading}`);
      wrote = heading;
    }
    out.push(line.trimEnd());
  }
  const all = out.join('\n');
  return all.length > MAX_MEMORY ? all.slice(0, MAX_MEMORY) : all;
}

export function memoryBlock(selected: string): string {
  return `## Notes from earlier tasks (${MEMORY_FILE})

These helped or caught someone out before. They are hints, not rules: check them against the code, which wins. Do not edit ${MEMORY_FILE}; Masna keeps it.

<memory>
${selected}
</memory>

`;
}

const oneLine = (s: string, max: number) => s.replace(/\s+/g, ' ').trim().slice(0, max);
const same = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').replace(/[.\s]+$/, '').trim();

/** Turns an agent's answer into changes, leaving out what is malformed, repeated or turned down before. */
export function toOps(state: MemoryState, current: string, lessons: Lessons, source: (from: number) => string | null): { ops: MemoryOp[]; next: number } {
  const have = notes(current);
  const ids = new Set(have.map((n) => n.id));
  const texts = new Set([...have.map((n) => same(n.text)), ...state.rejected.map(same)]);
  let next = Math.max(state.next, ...have.map((n) => Number(n.id.slice(1)) + 1));
  const ops: MemoryOp[] = [];
  for (const id of new Set(lessons.remove)) if (ids.has(id)) ops.push({ op: 'remove', id });
  for (const u of lessons.update) {
    const text = oneLine(u.text, MAX_NOTE_CHARS);
    const src = source(u.from);
    if (ids.has(u.id) && text && src && !texts.has(same(text))) ops.push({ op: 'update', id: u.id, text, source: src });
  }
  for (const a of lessons.add) {
    const text = oneLine(a.text, MAX_NOTE_CHARS);
    const src = source(a.from);
    if (!text || !src || texts.has(same(text))) continue;
    texts.add(same(text));
    const paths = a.paths ? oneLine(a.paths.replace(/[#`]/g, ''), 80) : '';
    ops.push({ op: 'add', id: `m${next++}`, paths: paths && paths !== EVERYWHERE && paths !== '**' ? paths : null, text, source: src });
  }
  return { ops, next };
}

/** Applies changes to the file line by line, so what you wrote stays as you wrote it. */
export function applyOps(text: string, ops: MemoryOp[]): { text: string; applied: MemoryOp[] } {
  let lines = (text.trim() ? text : HEADER).replace(/\n+$/, '').split('\n');
  const applied: MemoryOp[] = [];
  const at = (id: string) => lines.findIndex((l) => NOTE_RE.exec(l)?.[1] === id);
  const emptied = new Set<string>();
  const headingOf = (i: number) => lines.slice(0, i).reverse().find((l) => /^##\s/.test(l));
  for (const op of ops) {
    const i = at(op.id);
    if (op.op === 'remove') {
      if (i < 0) continue;
      const h = headingOf(i);
      if (h) emptied.add(h);
      lines.splice(i, 1);
    } else if (op.op === 'update') {
      if (i < 0) continue;
      lines[i] = `- [${op.id}] ${op.text} (${op.source})`;
    } else {
      if (i >= 0 || notes(lines.join('\n')).length >= MAX_NOTES) continue;
      const title = `## ${op.paths ?? EVERYWHERE}`;
      const line = `- [${op.id}] ${op.text} (${op.source})`;
      const h = lines.findIndex((l) => l.trim() === title);
      if (h < 0) lines.push('', title, line);
      else {
        let end = h + 1;
        while (end < lines.length && !/^##\s/.test(lines[end])) end++;
        while (end > h + 1 && !lines[end - 1].trim()) end--;
        lines.splice(end, 0, line);
      }
    }
    applied.push(op);
  }
  // A heading Masna emptied goes with its last note.
  for (const title of emptied) {
    const h = lines.indexOf(title);
    if (h < 0) continue;
    let end = h + 1;
    while (end < lines.length && !/^##\s/.test(lines[end])) end++;
    if (lines.slice(h + 1, end).every((l) => !l.trim())) lines.splice(h, end - h);
  }
  return { text: `${lines.join('\n').replace(/\n+$/, '')}\n`, applied };
}

const PR_TITLE = 'Masna memory: notes from recent tasks';
const PR_BODY = `Notes Masna learned from recent tasks, for its agents. Each line says where it came from.

- **Merge** to have agents use them.
- **Edit or delete** lines here first if some are wrong. A deleted line does not come back.
- **Close** to drop them all.

Once you have edited this branch, Masna leaves it alone and holds new notes until you merge or close it.`;

/**
 * Brings the memory PR up to date with the pending changes. Also notices what happened to the last one:
 * notes you turned down (closed, or deleted before or after merging) are remembered and left out.
 * `save` keeps the state halfway, so a failure later on is not mistaken for your answer.
 */
export async function publishMemory(client: MemoryPrClient, before: MemoryState, save?: (s: MemoryState) => Promise<void>): Promise<MemoryState> {
  const state: MemoryState = structuredClone(before);
  const branch = await client.defaultBranch();
  if (branch === MEMORY_BRANCH) throw new Error(`the default branch is ${MEMORY_BRANCH}, which Masna keeps for itself`);
  const file = await client.fileAt(branch, MEMORY_FILE);
  const base = file?.text ?? '';
  const here = notes(base);
  const onBase = new Set(here.map((n) => n.id));
  const reject = (t: string) => void (state.rejected.includes(t) || state.rejected.push(t));

  let open = false;
  const masnaRemoved = new Set<string>();
  if (state.pr) {
    const found = await client.prFor(MEMORY_BRANCH);
    const mine = found?.number === state.pr.number ? found : null;
    open = mine?.state === 'open';
    if (!open) {
      const merged = mine?.state === 'merged';
      const done = new Set(state.pr.ops.map((o) => JSON.stringify(o)));
      for (const o of state.pr.ops) {
        if (o.op === 'add' && !onBase.has(o.id)) reject(o.text);
        if (o.op === 'remove' && merged) masnaRemoved.add(o.id);
      }
      state.pending = state.pending.filter((o) => !done.has(JSON.stringify(o)));
      state.pr = null;
    }
  }
  // Gone from the default branch without Masna removing it: you deleted it.
  for (const n of state.seen) if (!onBase.has(n.id) && !masnaRemoved.has(n.id)) reject(n.text);
  state.seen = here;
  state.rejected = state.rejected.slice(-200);

  let inBranch: { text: string; blob: string } | null = null;
  if (open) {
    inBranch = await client.fileAt(MEMORY_BRANCH, MEMORY_FILE);
    if (inBranch?.text !== state.pr!.written) return state; // you edited the PR: it is yours until merged or closed
  }
  const { text, applied } = applyOps(base, state.pending);
  state.pending = applied;
  if (!applied.length || text === base) {
    state.pending = [];
    return state;
  }
  if (open && state.pr!.base === base) {
    if (text !== state.pr!.written) await client.putFile({ branch: MEMORY_BRANCH, path: MEMORY_FILE, text, blob: inBranch!.blob, message: PR_TITLE });
    state.pr = { ...state.pr!, ops: applied, written: text };
    return state;
  }
  // The file changed on the default branch under the open PR, or there is no PR: start again from there.
  if (open) {
    await client.closePullRequest(state.pr!.number);
    state.pr = null;
    // Saved now: if the next steps fail, the next run must not read this close as you turning the notes down.
    await save?.(state);
  }
  const tip = await client.branchTip(branch);
  const made = await client.createBranch(MEMORY_BRANCH, tip);
  if (made.exists) await client.resetBranch(MEMORY_BRANCH, tip);
  else if (!made.created) throw new Error(`GitHub did not let Masna make the branch ${MEMORY_BRANCH}: ${made.message.slice(0, 200)}`);
  await client.putFile({ branch: MEMORY_BRANCH, path: MEMORY_FILE, text, blob: file?.blob, message: PR_TITLE });
  const pr = await client.openPullRequest({ head: MEMORY_BRANCH, base: branch, title: PR_TITLE, body: PR_BODY });
  state.pr = { number: pr.number, url: pr.url, ops: applied, written: text, base };
  return state;
}

/** The working copy's memory file, when it is a plain file in a plain folder. Undefined: leave it alone. */
export function memorySnapshot(repo: string): string | null | undefined {
  const file = path.join(repo, MEMORY_FILE);
  const dir = fs.lstatSync(path.dirname(file), { throwIfNoEntry: false });
  if (!dir) return null;
  if (!dir.isDirectory()) return undefined;
  const st = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!st) return null;
  return st.isFile() ? fs.readFileSync(file, 'utf8') : undefined;
}

/** Puts the file back after an agent ran: no task changes it. Never writes through a link the agent made. */
export function restoreMemory(repo: string, before: string | null | undefined): boolean {
  if (before === undefined || memorySnapshot(repo) === before) return false;
  const file = path.join(repo, MEMORY_FILE);
  const dir = path.dirname(file);
  const st = fs.lstatSync(dir, { throwIfNoEntry: false });
  if (st && !st.isDirectory()) fs.rmSync(dir, { force: true });
  fs.rmSync(file, { recursive: true, force: true });
  if (before !== null) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, before);
  }
  return true;
}
