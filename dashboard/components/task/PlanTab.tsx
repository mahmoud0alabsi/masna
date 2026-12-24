'use client';

import type { TaskDetail } from '@api/types.ts';
import Link from 'next/link';
import { planParts, planRole } from '../../lib/plan';
import { InlineMarkdown, Markdown } from '../Markdown';
import { CARD, CardHead, Fold, StatusIcon, type Mark } from './parts';

type Row = NonNullable<NonNullable<TaskDetail['proof']>['checklist']>[number];
const MARK: Record<Row['status'], Mark> = { done: 'done', changed: 'changed', partial: 'warn', not_done: 'failed', missing: 'failed', unverified: 'unverified' };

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
    <section aria-label="Overlapping work" className="rounded-lg border border-st-needs/40 bg-st-needs/5 px-3.5 py-3">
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

export function PlanTab({ t, checklist, overlaps }: { t: TaskDetail['task']; checklist: Row[] | null; overlaps?: TaskDetail['overlaps'] }) {
  if (!t.plan)
    return (
      <p className="text-sm text-dim">{t.state === 'planning' || t.state === 'new' ? 'Writing the plan. This page updates on its own.' : 'This task has no plan.'}</p>
    );
  // Only a plan that is not built yet is written again when the request changes.
  const stale = t.planBodyHash && t.planBodyHash !== t.bodyHash && (t.state === 'plan_review' || t.state === 'approved');
  const parts = planParts(t.plan);
  const sorted = (role: string) => parts.filter((x) => planRole(x.title) === role);
  const reading = t.state === 'plan_review';
  const steps = sorted('steps');
  const done = checklist?.filter((c) => c.status === 'done' || c.status === 'changed').length;
  return (
    <div id="plan" className="flex scroll-mt-20 flex-col gap-3">
      <Approved t={t} />
      {overlaps && <Overlaps project={t.project} list={overlaps} />}
      {stale && <p className="text-xs text-st-needs">The request changed after this plan was written. The factory writes a new plan before building.</p>}

      {sorted('summary').map((x) => (
        <section key={x.title} aria-label={x.title} className={`px-3.5 py-3 ${CARD}`}>
          <h3 className="text-[13px] font-semibold">{x.title}</h3>
          <Markdown text={x.body} />
        </section>
      ))}

      {sorted('questions').map((x) => (
        <section key={x.title} aria-label={x.title} className="rounded-lg border border-st-needs/40 bg-st-needs/5 px-3.5 py-3">
          <h3 className="text-[13px] font-semibold">{x.title}</h3>
          <Markdown text={x.body} />
        </section>
      ))}

      {checklist ? (
        <section aria-label="Steps" className={CARD}>
          <CardHead title="Steps" note={`${done} of ${checklist.length} done`} />
          <ol className="flex flex-col gap-2.5 px-3.5 pb-3.5">
            {checklist.map((c) => (
              <li key={c.step} className="flex gap-2.5 text-[13px] leading-5">
                <StatusIcon mark={MARK[c.status]} />
                <span className="min-w-0 break-words">
                  <span className="mono mr-1.5 text-dim">{c.step}</span>
                  <InlineMarkdown text={c.text} />
                </span>
              </li>
            ))}
          </ol>
        </section>
      ) : (
        steps.map((x) => (
          <section key={x.title} aria-label={x.title} className={`px-3.5 py-3 ${CARD}`}>
            <h3 className="text-[13px] font-semibold">{x.title}</h3>
            <Markdown text={x.body} />
          </section>
        ))
      )}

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
          <div key={i} className={`px-3.5 py-1 ${CARD}`}>
            <Markdown text={x.body} />
          </div>
        ),
      )}
    </div>
  );
}
