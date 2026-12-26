// GET /api/projects/:id/memory: the repo's shared memory, and Masna's pull request for it while one is open.

import { workflowOf } from '../config.ts';
import { blobUrl } from '../hosts/github.ts';
import { selectNotes } from '../memory.ts';
import { MEMORY_FILE } from '../names.ts';
import type { FactoryService } from '../service.ts';
import type { MemoryView } from './types.ts';

export async function memoryView(service: FactoryService, id: string): Promise<MemoryView | null> {
  const p = service.project(id);
  if (!p) return null;
  const v: MemoryView = { path: MEMORY_FILE, on: Boolean(p.pipeline) && workflowOf(p).settings.memory, state: 'unknown', url: null, notes: 0, pr: null };
  if (!v.on || !service.tasks) return v;
  try {
    const stored = JSON.parse((await service.tasks.store.getCursor(`memory:${p.id}`)) || '{}').pr as { number: number; url: string } | undefined;
    const [found, open] = await Promise.all([service.memoryOf(p), stored ? service.prStateOf(p, stored.number).then((s) => s === 'open', () => false) : false]);
    return {
      ...v,
      state: found ? 'present' : 'none',
      url: found ? blobUrl(p.apiUrl, p.repo, found.branch, MEMORY_FILE) : null,
      // What agents get: your own lines count too, not only the ones Masna numbered.
      notes: found ? selectNotes(found.text, []).split('\n').filter((l) => /^\s*[-*]\s/.test(l)).length : 0,
      pr: stored && open ? { number: stored.number, url: stored.url } : null,
    };
  } catch {
    return v; // GitHub did not answer: show nothing rather than say there is no memory
  }
}
