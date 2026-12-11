// Dashboard pages for phase 2 tasks: the list, the new-task form, and one
// task with its plan, approval controls, runs and findings. Same rules as the
// rest of the dashboard: no script, every value escaped, every action a POST.

import type { ProjectConfig } from './config.ts';
import { esc, layout, plural, post, verdict, when, type PageCtx } from './dashboard.ts';
import type { LedgerEvent, StoredDecision } from './ledger.ts';
import type { Check, ChecklistRow } from './proof/checklist.ts';
import type { Proof } from './proof/store.ts';
import type { AgentRun, Task, TaskState } from './tasks/types.ts';

const STATE: Record<TaskState, [string, 'ok' | 'warn' | 'bad' | 'muted']> = {
  new: ['Queued', 'muted'],
  planning: ['Planning', 'muted'],
  plan_review: ['Waiting for approval', 'warn'],
  approved: ['Approved, waiting to build', 'muted'],
  building: ['Building', 'muted'],
  reviewing: ['Reviewing', 'muted'],
  fixing: ['Fixing review findings', 'muted'],
  pr_open: ['PR open', 'ok'],
  done: ['Done', 'ok'],
  cancelled: ['Cancelled', 'muted'],
  stuck: ['Stuck', 'bad'],
};
export const stateLabel = (s: TaskState) => STATE[s]?.[0] ?? s;
const state = (s: TaskState) => `<span class="state v-${STATE[s]?.[1] ?? 'muted'}">${esc(stateLabel(s))}</span>`;
const ACTIVE: TaskState[] = ['new', 'planning', 'approved', 'building', 'reviewing', 'fixing'];
const TERMINAL: TaskState[] = ['done', 'cancelled'];

function taskRow(t: Task): string {
  const src = t.linearKey ? `${esc(t.linearKey)}` : 'dashboard';
  const extra = t.state === 'stuck' && t.stuckReason ? ` · ${esc(t.stuckReason.slice(0, 120))}` : t.prNumber ? ` · PR #${t.prNumber}` : '';
  return `<li><div><a class="t-title" href="/tasks/${t.id}">${esc(t.title)}</a>
    <div class="t-meta">#${t.id} · ${esc(t.project)} · from ${src} · updated ${when(t.updatedAt)}${extra}</div></div>${state(t.state)}</li>`;
}

const group = (id: string, title: string, list: Task[], note = '') =>
  list.length
    ? `<section aria-labelledby="${id}"><h2 id="${id}">${esc(title)} <span class="dim">${list.length}</span></h2>${note}<ul class="tasks">${list.map(taskRow).join('')}</ul></section>`
    : '';

export function tasksPage(ctx: PageCtx, data: { tasks: Task[]; project: ProjectConfig | null; piped: ProjectConfig[] }): string {
  const { tasks, project } = data;
  const by = (states: TaskState[]) => tasks.filter((t) => states.includes(t.state));
  const done = by(TERMINAL);
  const newHref = project ? `/projects/${esc(project.id)}/tasks/new` : '/tasks/new';
  const filters = data.piped.length > 1
    ? `<nav class="filters" aria-label="Project">${[['', 'All projects'], ...data.piped.map((p) => [p.id, p.id])]
        .map(([id, label]) => `<a href="${id ? `/projects/${esc(id)}/tasks` : '/tasks'}"${(project?.id ?? '') === id ? ' aria-current="page"' : ''}>${esc(label)}</a>`)
        .join('')}</nav>`
    : '';
  const empty = !tasks.length
    ? `<p class="empty-row">No tasks yet. Write one here, or label a Linear issue <code>factory</code> in a project that has Linear set up.</p>`
    : '';
  const body = `<div class="page-h"><div><h1>Tasks${project ? ` <span class="dim">${esc(project.id)}</span>` : ''}</h1>
      <p class="sub">Each task gets a plan a person approves before any code is written.</p></div>
      <div class="act"><a class="btn" href="${newHref}">New task</a></div></div>
    ${filters}${empty}
    ${group('rev-h', 'Waiting for your approval', by(['plan_review']))}
    ${group('stuck-h', 'Stuck', by(['stuck']), '<p class="dim">The factory stopped and needs a person. Open a task to see why.</p>')}
    ${group('prog-h', 'In progress', by(ACTIVE))}
    ${group('pr-h', 'Pull request open', by(['pr_open']), '<p class="dim">The gate judges these like any other PR. A task closes when its PR merges.</p>')}
    ${done.length ? `<details><summary>Done and cancelled (${done.length})</summary><ul class="tasks">${done.map(taskRow).join('')}</ul></details>` : ''}`;
  const live = tasks.some((t) => ACTIVE.includes(t.state));
  return layout(ctx, 'Tasks', body, { active: 'tasks', refresh: live ? 10 : undefined });
}

export function newTaskPage(ctx: PageCtx, data: { piped: ProjectConfig[]; selected?: string; error?: string; title?: string; body?: string }): string {
  if (!data.piped.length) {
    return layout(ctx, 'New task', `<h1>New task</h1><p>No project has the task pipeline turned on. Run <code>factory project set &lt;id&gt; --pipeline on --push-token-env NAME</code> first.</p>`, { active: 'tasks' });
  }
  const opts = data.piped.map((p) => `<option value="${esc(p.id)}"${p.id === data.selected ? ' selected' : ''}>${esc(p.id)} (${esc(p.repo)})</option>`).join('');
  const linear = data.piped.find((p) => p.id === data.selected)?.linear;
  const body = `<p class="crumbs"><a href="/tasks">Tasks</a></p><h1>New task</h1>
    <p class="sub">The factory plans first. Nothing is built until a person approves the plan.${linear ? ' A Linear issue is created for it too.' : ''}</p>
    ${data.error ? `<p class="problems" role="alert">${esc(data.error)}</p>` : ''}
    <form method="post" action="/tasks"><input type="hidden" name="csrf" value="${esc(ctx.csrf)}">
      <div class="field"><label for="project">Project</label><select id="project" name="project">${opts}</select></div>
      <div class="field"><label for="title">What should change?</label><input id="title" name="title" required maxlength="200" value="${esc(data.title ?? '')}" placeholder="One line, like an issue title"></div>
      <div class="field"><label for="body">Details</label><span class="hint" id="body-hint">Why it is needed, what done looks like, anything the agent should not touch.</span>
        <textarea id="body" name="body" aria-describedby="body-hint" maxlength="20000">${esc(data.body ?? '')}</textarea></div>
      <button class="btn">Create task and plan it</button></form>`;
  return layout(ctx, 'New task', body, { active: 'tasks' });
}

function duration(r: AgentRun): string {
  if (!r.endedAt) return 'running';
  const s = Math.round((Date.parse(r.endedAt) - Date.parse(r.startedAt)) / 1000);
  return s < 90 ? `${s}s` : `${Math.round(s / 60)} min`;
}

const ROLE: Record<string, string> = { plan: 'Plan', build: 'Build', review: 'Review', fix: 'Fix', test: 'Tests', install: 'Install' };

function eventText(e: LedgerEvent): string {
  const pl = e.payload ?? {};
  const map: Record<string, string> = {
    'task.created': `Created from ${pl.source}`,
    'task.planning': 'Planning started',
    'task.planned': `Plan written (${pl.files} files)`,
    'task.approved': `Plan approved by ${pl.by ?? pl.approved_by ?? 'someone'}${pl.via ? ` in ${pl.via}` : ''}`,
    'task.revise_requested': `Changes to the plan requested${pl.by ? ` by ${pl.by}` : ''}`,
    'task.building': 'Build started',
    'task.built': `Built (${pl.files} files changed)`,
    'task.review_blocked': `Review found ${plural(pl.blocking ?? 0, 'blocking problem')}`,
    'task.fixed': `Fix round ${pl.round} done`,
    'task.pr_opened': `PR #${pl.pr} opened`,
    'task.step_failed': `Step failed (try ${pl.attempt}): ${String(pl.error ?? '').slice(0, 160)}`,
    'task.stuck': `Stuck: ${String(pl.reason ?? '').slice(0, 160)}`,
    'task.retried': `Retried by ${pl.by}`,
    'task.cancelled': `Cancelled${pl.by ? ` by ${pl.by}` : ''}`,
    'task.done': `Closed as done${pl.by ? ` by ${pl.by}` : ''}`,
    'task.plan_stale': 'The issue text changed, so the plan is being rewritten',
  };
  return esc(map[e.type] ?? e.type.replace(/^task\./, '').replaceAll('_', ' '));
}

const STEP_ICON: Record<ChecklistRow['status'], [string, string]> = {
  done: ['✅', 'done'], changed: ['⚠️', 'changed on purpose'], partial: ['🟡', 'partly done'], not_done: ['❌', 'not done'], missing: ['❌', 'not mentioned by the reviewer'], unverified: ['❔', 'claimed done, not verified'],
};
const unverified = (c: Check) => (c.ok ? '' : ` <span class="bad">not verified: ${esc(c.reason)}</span>`);

/** The same proof the PR shows, for people reading the dashboard. Images come from the local copy. */
function proofSection(taskId: number, p: Proof): string {
  const r = p.receipt;
  const head = p.commit ? `for commit <code>${esc(p.commit.slice(0, 7))}</code>` : '<span class="bad">the tests did not run on the pushed commit</span>';
  const receipt = !r || !r.command
    ? '<p class="dim">No test_command in the policy, so no tests ran.</p>'
    : `<p>${r.ok ? '<span class="ok">Tests passed</span>' : '<span class="bad">Tests failed</span>'}: ${
        r.counts ? `${r.counts.passed} passed, ${r.counts.failed} failed${r.counts.skipped ? `, ${r.counts.skipped} skipped` : ''}` : 'counts not recognised'
      } <span class="dim">(<code>${esc(r.command)}</code>, ${Math.round(r.seconds)}s, exit ${r.exitCode})</span></p>${
        r.changedTests.names.length ? `<p class="dim">New or changed tests: ${r.changedTests.names.map((n) => `“${esc(n)}”`).join(', ')}</p>` : ''
      }${r.changedByTests.length ? `<p class="bad">The test run changed: ${r.changedByTests.map((f) => `<code>${esc(f)}</code>`).join(', ')}</p>` : ''}`;
  const checklist = !p.hasSteps
    ? '<p class="dim">This task\'s plan has no step list.</p>'
    : !p.checklist
      ? '<p class="bad">Checklist missing: the reviewer did not give a usable checklist.</p>'
      : `<table class="jobs"><thead><tr><th scope="col">Step</th><th scope="col">Status</th><th scope="col">Where</th><th scope="col">Shown by</th></tr></thead><tbody>${p.checklist
          .map((c) => {
            const [icon, label] = STEP_ICON[c.status];
            const where = c.where.map((w) => `<code>${esc(w.file)}:${w.lines[0]}-${w.lines[1]}</code>${unverified(w.check)}`).join('<br>') || '<span class="dim">—</span>';
            const tests = c.tests.map((t) => `“${esc(t.name)}”${unverified(t.check)}`).join('<br>') || '<span class="dim">—</span>';
            return `<tr><td>${c.step}. ${esc(c.text)}${c.reason ? `<br><span class="dim">${esc(c.reason)}</span>` : ''}</td><td><span aria-hidden="true">${icon}</span> ${label}</td><td>${where}</td><td>${tests}</td></tr>`;
          })
          .join('')}</tbody></table>`;
  const s = p.screenshots;
  const shots = !s
    ? ''
    : 'error' in s
      ? `<h3>Screenshots</h3><p class="bad">Screenshots could not be taken: ${esc(s.error)}</p>`
      : `<h3>Screenshots</h3><div class="shots">${s.shots
          .map((x) => {
            const file = x.path.split('/').pop()!;
            return `<figure><img src="/tasks/${taskId}/proof/${esc(file)}" alt="${esc(`${x.side} ${x.page} at ${x.width}px`)}" loading="lazy" width="${x.width > 600 ? 320 : 160}"><figcaption class="dim">${esc(x.side)} <code>${esc(x.page)}</code> ${x.width}px</figcaption></figure>`;
          })
          .join('')}</div>`;
  return `<section aria-labelledby="proof-h"><h2 id="proof-h">Proof of work <span class="dim">${head}</span></h2>${receipt}<h3>Plan checklist</h3>${checklist}${shots}</section>`;
}

export function taskPage(
  ctx: PageCtx,
  data: {
    task: Task;
    project: ProjectConfig | undefined;
    runs: AgentRun[];
    events: LedgerEvent[];
    decision?: StoredDecision;
    need: string[] | null | { error: string };
    canApproveHere: boolean;
    approveNote: string;
    proof?: Proof | null;
  },
): string {
  const t = data.task;
  const terminal = TERMINAL.includes(t.state);
  const links = [
    t.linearUrl ? `<a href="${esc(t.linearUrl)}">${esc(t.linearKey ?? 'Linear issue')}</a>` : '',
    t.prUrl ? `<a href="${esc(t.prUrl)}">PR #${t.prNumber}</a>` : '',
  ].filter(Boolean).join(' · ');
  const need = data.need;
  const who =
    need === null
      ? 'Anyone may approve: no approval rule in the policy matches these files.'
      : Array.isArray(need)
        ? `Needs approval from: ${need.map(esc).join(', ')}.`
        : `<span class="bad">Could not read the policy, so nobody can approve yet: ${esc(need.error.replace(/:\s*\{.*$/s, '').slice(0, 200))}</span>`;
  const approve =
    t.state === 'plan_review'
      ? `<section class="approve" aria-labelledby="ap-h"><h2 id="ap-h">Approve this plan?</h2><p class="dim">${who} ${esc(data.approveNote)}</p>${
          data.canApproveHere && (need === null || Array.isArray(need))
            ? `<div class="row"><form method="post" action="/tasks/${t.id}/approve" class="inline"><input type="hidden" name="csrf" value="${esc(ctx.csrf)}"><input type="hidden" name="plan_hash" value="${esc(t.planHash ?? '')}"><button class="btn">Approve plan</button></form>
              <details><summary>Request changes</summary><form method="post" action="/tasks/${t.id}/revise"><input type="hidden" name="csrf" value="${esc(ctx.csrf)}"><input type="hidden" name="plan_hash" value="${esc(t.planHash ?? '')}">
                <div class="field"><label for="notes">What should the plan do differently?</label><textarea id="notes" name="notes" required maxlength="5000"></textarea></div>
                <button>Send back for a new plan</button></form></details></div>`
            : ''
        }</section>`
      : '';
  const stuck =
    t.state === 'stuck'
      ? `<div class="problems" role="alert"><p><b>Stuck.</b> ${esc(t.stuckReason ?? '')}</p>${post(ctx, `/tasks/${t.id}/retry`, 'Retry', { cls: 'btn' })}</div>`
      : '';
  const approved = t.approvedBy ? `<p class="dim">Plan approved by ${esc(t.approvedBy)} on the ${esc(t.approvedVia ?? '')}${t.approvedVia === 'linear' ? ' issue' : ''}.</p>` : '';
  const plan = t.plan
    ? `<section aria-labelledby="plan-h"><h2 id="plan-h">Plan</h2>${approved}<div class="plan">${esc(t.plan)}</div>
        ${t.planFiles.length ? `<p class="dim">Files it expects to touch: ${t.planFiles.map((f) => `<code>${esc(f)}</code>`).join(', ')}</p>` : ''}</section>`
    : t.state === 'planning' || t.state === 'new'
      ? `<p class="dim">Writing the plan. This page refreshes on its own.</p>`
      : '';
  const findings = t.findings.length
    ? `<section aria-labelledby="fi-h"><h2 id="fi-h">Review findings <span class="dim">after ${plural(t.fixRounds, 'fix round')}</span></h2><ul class="findings">${t.findings
        .map((f) => `<li><span class="sev-${esc(f.severity)}">${esc(f.severity)}</span>${f.file ? ` <code>${esc(f.file)}</code>` : ''} ${esc(f.message.split('\n')[0])}</li>`)
        .join('')}</ul></section>`
    : '';
  const gate = data.decision
    ? `<p>The gate says ${verdict(data.decision.verdict)} for this PR. <a href="/projects/${esc(t.project)}/prs/${t.prNumber}">See why</a>.</p>`
    : t.prNumber
      ? '<p class="dim">The gate has not judged this PR yet.</p>'
      : '';
  const cost = data.runs.reduce((a, r) => a + (r.usage?.costUsd ?? 0), 0);
  const runs = data.runs.length
    ? `<section aria-labelledby="runs-h"><h2 id="runs-h">Runs</h2><table class="jobs"><thead><tr><th scope="col">Step</th><th scope="col">Ran with</th><th scope="col">Result</th><th scope="col">Took</th><th scope="col">Cost</th></tr></thead><tbody>${data.runs
        .map(
          (r) => `<tr><td>${esc(ROLE[r.role] ?? r.role)}</td><td class="dim">${esc(r.runner)}</td><td>${r.endedAt ? (r.ok ? '<span class="ok">ok</span>' : `<span class="bad">failed</span> <span class="dim">${esc(r.summary.slice(0, 140))}</span>`) : '<span class="dim">running</span>'}</td><td class="n">${duration(r)}</td><td class="n">${r.usage?.costUsd !== undefined ? `$${r.usage.costUsd.toFixed(2)}` : '<span class="dim">n/a</span>'}</td></tr>`,
        )
        .join('')}</tbody></table>${cost ? `<p class="dim">Reported cost so far: $${cost.toFixed(2)}. Subscription runs may not report cost.</p>` : ''}</section>`
    : '';
  const history = data.events.length
    ? `<details><summary>History (${data.events.length})</summary><ul class="log">${data.events.map((e) => `<li><span class="dim">${when(e.ts)}</span> ${eventText(e)}</li>`).join('')}</ul></details>`
    : '';
  const body = `<p class="crumbs"><a href="/tasks">Tasks</a> <span aria-hidden="true">/</span> #${t.id}</p>
    <div class="page-h"><div><h1><span class="num">#${t.id}</span> ${esc(t.title)}</h1>
      <p class="sub">${state(t.state)} ${esc(t.project)}${links ? ` · ${links}` : ''} · created ${when(t.createdAt)}</p></div>
      <div class="act">${terminal ? '' : post(ctx, `/tasks/${t.id}/cancel`, 'Cancel task', { cls: 'quiet' })}</div></div>
    ${stuck}${approve}
    <section aria-labelledby="req-h"><h2 id="req-h">Request</h2><div class="plan">${esc(t.body.trim() || '(no description)')}</div></section>
    ${t.reviseNotes && t.state !== 'plan_review' ? `<p class="dim">Last change request: ${esc(t.reviseNotes)}</p>` : ''}
    ${plan}${gate}${data.proof ? proofSection(t.id, data.proof) : ''}${findings}${runs}${history}`;
  return layout(ctx, `#${t.id} ${t.title}`, body, { active: 'tasks', refresh: ACTIVE.includes(t.state) ? 8 : undefined });
}
