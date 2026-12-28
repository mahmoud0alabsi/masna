// GET /api/projects/:id/rules: whether the repo has a MASNA.md, and if not, the task that would write one.

import { blobUrl } from '../hosts/github.ts';
import { RULES_FILE } from '../names.ts';
import { DRAFT_TASK, MAX_RULES } from '../rules.ts';
import { workflowOf } from '../config.ts';
import type { FactoryService } from '../service.ts';
import { PRESET_INFO } from '../workflow/workflow.ts';
import type { RulesView } from './types.ts';

export async function rulesView(service: FactoryService, id: string): Promise<RulesView | null> {
  const p = service.project(id);
  if (!p) return null;
  const wf = p.pipeline ? workflowOf(p) : null;
  const tasks = wf && service.tasks ? await service.tasks.store.list(p.id) : [];
  const open = tasks.find((t) => t.title === DRAFT_TASK.title && t.state !== 'done' && t.state !== 'cancelled');
  const v: RulesView = {
    path: RULES_FILE,
    state: 'unknown',
    url: null,
    tooLong: false,
    reviewed: wf?.settings.review !== 'off',
    task: open ? { id: open.id, num: open.num } : null,
    draft: DRAFT_TASK,
    cannotDraft: !wf ? 'Turn the pipeline on for this project first.' : !wf.settings.buildTasks ? `The ${PRESET_INFO[wf.preset].name} workflow does not build tasks. Add the file yourself, or pick another workflow.` : null,
  };
  try {
    const found = await service.rulesOf(p);
    if (!found) return { ...v, state: 'none' };
    return { ...v, state: 'present', url: blobUrl(p.apiUrl, p.repo, found.branch, RULES_FILE), tooLong: found.text.length > MAX_RULES };
  } catch {
    return v; // GitHub did not answer: say nothing rather than offer to write a file that may be there
  }
}
