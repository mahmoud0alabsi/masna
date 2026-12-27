'use client';

// The "Plan and request" tab. The plan is the page: one column at reading width. The request is
// the reference beside it (under it where there is no room), and the page's text only while there
// is no plan to read.

import type { TaskDetail } from '@api/types.ts';
import { StatusIcon } from './parts';
import { PlanTab } from './PlanTab';
import { RequestTab } from './RequestTab';

/** Why there is no plan to show, and what happens next. */
function noPlan(t: TaskDetail['task'], mode?: string): { title: string; more: string; working: boolean } {
  if (mode === 'off' && t.source !== 'pr') return { title: 'No plan', more: 'Planning is off for this task, so it goes straight to the build.', working: false };
  if (mode === 'task' && t.state === 'planning') return { title: 'An agent is reading your task', more: 'Your task is the plan. The files and steps read from it show here shortly.', working: true };
  if (t.state === 'planning') return { title: 'An agent is writing the plan', more: 'It shows here as soon as it is written. This page updates on its own.', working: true };
  if (t.state === 'new') return { title: 'Waiting to start', more: 'The plan shows here once an agent has written it.', working: false };
  if (t.source === 'pr') return { title: 'No plan', more: 'Masna reviewed a pull request you wrote, so there was nothing to plan.', working: false };
  return { title: 'No plan', more: 'No plan was written for this task.', working: false };
}

export function PlanAndRequest({ d, now, workflow }: { d: TaskDetail; now: number; workflow?: { name: string; href: string } }) {
  const t = d.task;
  if (!t.plan) {
    const say = noPlan(t, d.workflow?.settings.planMode);
    return (
      <div className="flex max-w-[620px] flex-col gap-6">
        <section id="plan" aria-labelledby="plan-h" className="flex scroll-mt-20 items-start gap-2.5">
          {say.working && <StatusIcon mark="running" label="Working" />}
          <div>
            <h3 id="plan-h" className="text-[13px] leading-5 font-[550]">
              {say.title}
            </h3>
            <p className="text-[13px] text-dim">{say.more}</p>
          </div>
        </section>
        <div className="border-t border-line pt-5">
          <RequestTab t={t} now={now} workflow={workflow} />
        </div>
      </div>
    );
  }
  return (
    <div className="@container/pr">
      <div className="grid gap-x-9 gap-y-7 [&>*]:min-w-0 @[760px]/pr:grid-cols-[minmax(0,580px)_minmax(210px,300px)]">
        <div className="max-w-[620px]">
          <PlanTab t={t} checklist={d.proof?.checklist ?? null} overlaps={d.overlaps} history={d.history} earlier={d.earlierPlans} now={now} />
        </div>
        {/* Beside the plan the request stays in view while the plan scrolls, and scrolls on its own when it is long. */}
        <aside className="flex min-h-0 flex-col border-t border-line pt-5 @[760px]/pr:sticky @[760px]/pr:top-5 @[760px]/pr:max-h-[calc(100dvh-9.5rem)] @[760px]/pr:self-start @[760px]/pr:border-t-0 @[760px]/pr:pt-0 @[760px]/pr:pl-7 @[760px]/pr:shadow-[inset_1px_0_0_var(--line)]">
          <RequestTab t={t} now={now} workflow={workflow} side />
        </aside>
      </div>
    </div>
  );
}
