// GET /api/projects/:id/memory: the repo's shared memory, and Masna's pull request for it while one is open.

import { workflowOf } from '../config.ts';
import { blobUrl } from '../hosts/github.ts';
import { effectiveMemory, selectNotes, type MemoryState } from '../memory.ts';
import { MEMORY_FILE } from '../names.ts';
import type { FactoryService } from '../service.ts';
import type { MemoryChangeView, MemoryView } from './types.ts';

/** A change you have not answered is listed this long; it stays applied after that. */
const SHOWN_MS = 7 * 24 * 60 * 60_000;

/** Notes learned before tasks were named by number say the task's id: it is read as the number. */
const byNumber = (source: string, taskId: number, nums: ReadonlyMap<number, number>): string =>
  source.endsWith(`task ${taskId}`) && nums.has(taskId) ? `${source.slice(0, -String(taskId).length)}${nums.get(taskId)}` : source;

function changesOf(state: Partial<MemoryState>, now: number, nums: ReadonlyMap<number, number>): MemoryChangeView[] {
  const open = (state.log ?? []).filter((c) => c.status === 'waiting' || (c.status === 'applied' && !c.seen && now - Date.parse(c.at) < SHOWN_MS));
  return [...open]
    .sort((a, b) => Number(b.status === 'waiting') - Number(a.status === 'waiting') || b.at.localeCompare(a.at))
    .map((c) => ({
      id: c.id,
      at: c.at,
      kind: c.op.op,
      text: c.op.op === 'remove' ? (c.was ?? c.op.id) : c.op.text,
      ...(c.op.op === 'update' && c.was ? { was: c.was } : {}),
      source: c.op.op === 'remove' ? null : byNumber(c.op.source, c.taskId, nums),
      waiting: c.status === 'waiting',
      ...(c.by ? { by: c.by } : {}),
    }));
}

export async function memoryView(service: FactoryService, id: string): Promise<MemoryView | null> {
  const p = service.project(id);
  if (!p) return null;
  const settings = workflowOf(p).settings;
  const v: MemoryView = { path: MEMORY_FILE, on: Boolean(p.pipeline) && settings.memory, state: 'unknown', url: null, notes: 0, pr: null, byPr: settings.memoryPr, changes: [] };
  if (!v.on || !service.tasks) return v;
  const state = JSON.parse((await service.tasks.store.getCursor(`memory:${p.id}`)) || '{}') as Partial<MemoryState>;
  const nums = new Map((await service.tasks.store.list(p.id)).map((t) => [t.id, t.num]));
  v.changes = changesOf(state, Date.now(), nums);
  try {
    const stored = state.pr;
    const [found, open] = await Promise.all([service.memoryOf(p), stored ? service.prOpen(p, stored.number) : false]);
    const text = effectiveMemory(found?.text ?? null, state);
    return {
      ...v,
      state: text ? 'present' : 'none',
      url: found ? blobUrl(p.apiUrl, p.repo, found.branch, MEMORY_FILE) : null,
      // What agents get: your own lines count too, not only the ones Masna numbered.
      notes: text ? selectNotes(text, []).split('\n').filter((l) => /^\s*[-*]\s/.test(l)).length : 0,
      pr: stored && open ? { number: stored.number, url: stored.url } : null,
    };
  } catch {
    return v; // GitHub did not answer: show nothing rather than say there is no memory
  }
}
