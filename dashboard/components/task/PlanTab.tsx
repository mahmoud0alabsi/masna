'use client';

import type { TaskDetail } from '@api/types.ts';
import Link from 'next/link';
import { useState } from 'react';
import { planParts, planRole, shownSteps } from '../../lib/plan';
import { InlineMarkdown, Markdown } from '../Markdown';
import { Fold, StatusIcon } from './parts';

type Row = NonNullable<NonNullable<TaskDetail['proof']>['checklist']>[number];

function Approved({ t }: { t: TaskDetail['task'] }) {
  if (!t.approvedBy) return null;
  // Masna is for one developer: an email is you, acting from the dashboard.
  const who = t.approvedVia === 'workflow' ? null : t.approvedBy.includes('@') ? 'you' : t.approvedBy;
  return (
    <p className="flex items-center gap-2 text-[12.5px] text-dim">
      <StatusIcon mark="done" label="Approved" />
      {who ? (
        <span>
          Approved by <b className="text-ink">{who}</b> on {t.approvedVia === 'linear' ? 'the Linear issue' : t.approvedVia === 'github' ? 'the GitHub board' : 'the dashboard'}
        </span>
      ) : (
        <span>Low risk: the workflow started it without asking</span>
      )}
    </p>
  );
}

/** Unmerged work on the same files, shown before you approve: merging both may end in a conflict. */
function Overlaps({ project, list }: { project: string; list: NonNullable<TaskDetail['overlaps']> }) {
  return (
    <section aria-label="Overlapping work" className="rounded-lg border border-you/40 bg-you/5 px-3.5 py-3">
      <h3 className="text-[13px] font-semibold">Unmerged work changes the same files</h3>
      <p className="mt-0.5 text-[12.5px] text-dim">Approve now, or merge that work first so this task builds on it.</p>
      <ul className="mt-2 flex flex-col gap-2">
        {list.map((o) => (
          <li key={o.task} className="text-[13px] leading-5">
            <Link href={`/p/${encodeURIComponent(project)}/tasks/${o.task}`} className="font-medium underline underline-offset-2">
              #{o.task} {o.title}
            </Link>
            {o.pr && <span className="text-dim"> · PR #{o.pr.number}</span>}
            <span className="mono mt-0.5 block text-xs break-all text-dim">{o.files.join(', ')}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** What a step that is not plainly done says under it. */
const NOT_DONE: Partial<Record<Row['status'], string>> = { partial: 'Partly done', not_done: 'Not shown as done', missing: 'Not shown as done', unverified: 'Not verified', changed: 'Changed on purpose' };
const H = 'text-[13px] font-[550]';

/** The plan's heading says where it stands: waiting for you, approved by you, or started without asking. */
function planTitle(t: TaskDetail['task']): string {
  if (t.state === 'plan_review') return 'The plan';
  if (!t.approvedBy) return 'Plan';
  return t.approvedVia === 'workflow' ? 'The plan Masna started on its own' : t.approvedBy.includes('@') ? 'The plan you approved' : `The plan ${t.approvedBy} approved`;
}

export function PlanTab({ t, checklist, overlaps }: { t: TaskDetail['task']; checklist: Row[] | null; overlaps?: TaskDetail['overlaps'] }) {
  const [all, setAll] = useState(false);
  if (!t.plan)
    return (
      <section aria-labelledby="plan-h" id="plan">
        <h3 id="plan-h" className={`mb-2 ${H}`}>
          Plan
        </h3>
        <p className="text-[13px] text-dim">{t.state === 'planning' || t.state === 'new' ? 'Writing the plan. This page updates on its own.' : 'This task has no plan.'}</p>
      </section>
    );
  // Only a plan that is not built yet is written again when the request changes.
  const stale = t.planBodyHash && t.planBodyHash !== t.bodyHash && (t.state === 'plan_review' || t.state === 'approved');
  const parts = planParts(t.plan);
  const sorted = (role: string) => parts.filter((x) => planRole(x.title) === role);
  const reading = t.state === 'plan_review';
  const steps = sorted('steps');
  const done = checklist?.filter((c) => c.status === 'done' || c.status === 'changed').length;
  return (
    <section id="plan" aria-labelledby="plan-h" className="flex scroll-mt-20 flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 id="plan-h" className={H}>
          {planTitle(t)}
        </h3>
        {checklist && (
          <span className="text-xs text-dim">
            {done} of {checklist.length} steps shown as done
          </span>
        )}
      </div>
      {overlaps && <Overlaps project={t.project} list={overlaps} />}
      {stale && <p className="text-xs text-you">The request changed after this plan was written. Masna writes a new plan before building.</p>}

      {/* While the plan waits for you, what it changes and what it asks come before its steps. */}
      {reading &&
        [...sorted('summary'), ...sorted('questions')].map((x) => (
          <div key={x.title}>
            <h4 className="text-[12.5px] font-medium text-dim">{x.title}</h4>
            <Markdown text={x.body} />
          </div>
        ))}

      {checklist ? (
        <ol aria-label="Steps" className="flex flex-col gap-[7px]">
          {(all || reading ? checklist : shownSteps(checklist)).map((c) => {
            const word = c.status === 'done' ? null : NOT_DONE[c.status];
            return (
              <li key={c.step} className="relative pl-[26px] text-[13px] [overflow-wrap:anywhere]">
                <span aria-hidden className="absolute top-px left-0 grid size-[18px] place-items-center rounded-full bg-sunk text-[11px] text-dim">
                  {c.step}
                </span>
                <span className="sr-only">Step {c.step}: </span>
                <InlineMarkdown text={c.text} />
                {word && <em className={`block text-xs font-medium not-italic ${c.status === 'changed' ? 'text-dim' : 'text-you'}`}>{word}</em>}
              </li>
            );
          })}
          {!all && !reading && shownSteps(checklist).length < checklist.length && (
            <li className="relative pl-[26px] text-[13px]">
              <span aria-hidden className="absolute top-px left-0 grid size-[18px] place-items-center rounded-full bg-sunk text-[11px] text-dim">
                …
              </span>
              <button type="button" onClick={() => setAll(true)} className="text-faint underline-offset-2 hover:text-ink hover:underline">
                {checklist.length - shownSteps(checklist).length} more steps
              </button>
            </li>
          )}
        </ol>
      ) : (
        steps.map((x) => (
          <div key={x.title} aria-label={x.title}>
            <Markdown text={x.body} />
          </div>
        ))
      )}
      <Approved t={t} />

      {!reading &&
        [...sorted('summary'), ...sorted('questions')].map((x) => (
          <Fold key={x.title} title={x.title}>
            <Markdown text={x.body} />
          </Fold>
        ))}

      {t.planFiles.length > 0 && !parts.some((x) => /^files\b/i.test(x.title)) && (
        <Fold title="Files it expects to touch" note={t.planFiles.length} open={reading}>
          <ul className="flex flex-col gap-1">
            {t.planFiles.map((f) => (
              <li key={f} className="mono text-xs break-all">{f}</li>
            ))}
          </ul>
        </Fold>
      )}

      {sorted('other').map((x, i) =>
        x.title ? (
          // While the plan waits for you, it is all open: you are deciding on it.
          <Fold key={`${x.title}-${i}-${reading}`} title={x.title} open={reading}>
            <Markdown text={x.body} />
          </Fold>
        ) : (
          <div key={i}>
            <Markdown text={x.body} />
          </div>
        ),
      )}
    </section>
  );
}
