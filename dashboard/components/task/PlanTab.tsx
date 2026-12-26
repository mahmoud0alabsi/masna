'use client';

// The plan, laid out for the one read it gets before it is approved: its opening sentence first,
// then the parts a reviewer checks (risks and questions, steps, files, tests), then the detail.
// A plan that does not follow the planner's headings is shown as written.

import type { TaskDetail } from '@api/types.ts';
import { ChevronRight, CircleAlert, FilePen, GitCompareArrows, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { ago } from '../../lib/format';
import { countItems, filesByFolder, keepLines, planFileRows, planLayout, planSteps, planStory, shownSteps, splitLead, type PlanFile } from '../../lib/plan';
import { Chip } from '../Chip';
import { InlineMarkdown } from '../Markdown';
import { StatusIcon } from './parts';
import { PlanProse } from './PlanProse';

type Row = NonNullable<NonNullable<TaskDetail['proof']>['checklist']>[number];

const H = 'text-[13px] font-[550]';
const COUNT = 'mono text-xs font-normal text-faint';

/** One part of the plan: a short title with its count, a hairline above, and it folds. */
function Part({ id, title, count, open = true, children }: { id: string; title: string; count?: number; open?: boolean; children: ReactNode }) {
  return (
    <details id={id} open={open} className="group/part scroll-mt-4 border-t border-line pt-3.5">
      <summary className="-mx-1.5 flex cursor-pointer list-none items-center gap-2 rounded-md px-1.5 py-0.5 [&::-webkit-details-marker]:hidden">
        <h4 className={H}>{title}</h4>
        {count ? <span className={COUNT}>{count}</span> : null}
        <ChevronRight aria-hidden className="ml-auto size-3.5 text-faint transition-transform group-open/part:rotate-90 motion-reduce:transition-none" />
      </summary>
      <div className="pt-2.5">{children}</div>
    </details>
  );
}

/** Something to know before reading on: an icon, one sentence, and what happens next. */
export function Notice({ icon: Icon, title, children, label }: { icon: LucideIcon; title: string; children: ReactNode; label: string }) {
  return (
    <section aria-label={label} className="flex gap-3 rounded-[10px] bg-sunk px-3.5 py-3 ring-1 ring-line-2 ring-inset">
      <Icon aria-hidden className="mt-[2px] size-[15px] shrink-0 text-you" strokeWidth={1.75} />
      <div className="min-w-0 flex-1">
        <h4 className={H}>{title}</h4>
        <div className="mt-0.5 text-[12.5px] leading-[1.5] text-dim">{children}</div>
      </div>
    </section>
  );
}

function Approved({ t, at }: { t: TaskDetail['task']; at: string | null }) {
  if (!t.approvedBy) return null;
  // Masna is for one developer: an email is you, acting from the dashboard.
  const who = t.approvedVia === 'workflow' ? null : t.approvedBy.includes('@') ? 'you' : t.approvedBy;
  const when = at && (
    <time dateTime={at} title={new Date(at).toLocaleString()}>
      {', '}
      {new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
    </time>
  );
  return (
    <p className="flex items-start gap-2 text-[12.5px] text-dim">
      <StatusIcon mark="done" label="Approved" />
      {who ? (
        <span className="pt-px">
          Approved by <b className="font-medium text-ink">{who}</b> on {t.approvedVia === 'linear' ? 'the Linear issue' : t.approvedVia === 'github' ? 'the GitHub board' : 'the dashboard'}
          {when}
        </span>
      ) : (
        <span className="pt-px">Low risk: the workflow started it without asking{when}</span>
      )}
    </p>
  );
}

/** What a step that is not plainly done says under it. */
const NOT_DONE: Partial<Record<Row['status'], string>> = { partial: 'Partly done', not_done: 'Not shown as done', missing: 'Not shown as done', unverified: 'Not verified', changed: 'Changed on purpose' };

const NUM = 'absolute top-[2px] left-0 grid size-[18px] place-items-center rounded-full bg-sunk text-[11px] text-dim';

/** The steps as a numbered list. Once the work is reviewed each step says how it went, and the done ones fold. */
function Steps({ steps, all }: { steps: { step: number; text: string; status?: Row['status'] }[]; all: boolean }) {
  const [more, setMore] = useState(false);
  const shown = all || more ? steps : shownSteps(steps.map((s) => ({ ...s, status: s.status ?? 'done' })));
  return (
    <ol className="flex flex-col gap-2">
      {shown.map((c) => {
        const word = c.status && c.status !== 'done' ? NOT_DONE[c.status] : null;
        return (
          <li key={c.step} className="relative pl-[28px] text-sm leading-[1.55] [overflow-wrap:anywhere]">
            <span aria-hidden className={NUM}>
              {c.step}
            </span>
            <span className="sr-only">Step {c.step}: </span>
            <InlineMarkdown text={c.text} />
            {word && <em className={`block text-xs font-medium not-italic ${c.status === 'changed' ? 'text-dim' : 'text-you'}`}>{word}</em>}
          </li>
        );
      })}
      {shown.length < steps.length && (
        <li className="relative pl-[28px] text-[13px]">
          <span aria-hidden className={NUM}>
            …
          </span>
          <button type="button" onClick={() => setMore(true)} className="sf-tap rounded-sm text-dim underline underline-offset-2 hover:text-ink">
            {steps.length - shown.length} more steps, all done
          </button>
        </li>
      )}
    </ol>
  );
}

const NEW = <span className="ml-1.5 text-[11px] text-ok">new</span>;

/** The files the plan names. With notes, one file a line; without, one line a folder. */
function Files({ rows }: { rows: PlanFile[] }) {
  if (rows.some((r) => r.note))
    return (
      <ul className="flex flex-col gap-2">
        {rows.map((r) => (
          <li key={r.path} className="[overflow-wrap:anywhere]">
            <span className="mono text-xs text-ink">
              {r.path}
              {r.isNew && NEW}
            </span>
            {r.note && (
              <span className="block text-[13px] leading-[1.5] text-dim">
                <InlineMarkdown text={r.note} />
              </span>
            )}
          </li>
        ))}
      </ul>
    );
  return (
    <ul className="mono flex flex-col gap-1.5 text-xs leading-5">
      {filesByFolder(rows).map((g) => (
        <li key={g.dir} className="grid gap-x-3 @[440px]:grid-cols-[minmax(0,9.5rem)_minmax(0,1fr)]">
          <span className="text-faint [overflow-wrap:anywhere]">{g.dir || './'}</span>
          <span className="flex flex-wrap gap-x-4">
            {g.files.map((f) => (
              <span key={f.path} className="text-ink [overflow-wrap:anywhere]">
                <span className="sr-only">{g.dir}</span>
                {f.name}
                {f.isNew && NEW}
              </span>
            ))}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** The plan's heading says where it stands: waiting for you, approved by you, or started without asking. */
function planTitle(t: TaskDetail['task']): string {
  if (t.state === 'plan_review') return 'The plan';
  if (!t.approvedBy) return 'Plan';
  return t.approvedVia === 'workflow' ? 'The plan Masna started on its own' : t.approvedBy.includes('@') ? 'The plan you approved' : `The plan ${t.approvedBy} approved`;
}

const ORDINAL = ['first', 'second', 'third', 'fourth', 'fifth'];

export function PlanTab({ t, checklist, overlaps, history, now }: {
  t: TaskDetail['task'];
  checklist: Row[] | null;
  overlaps?: TaskDetail['overlaps'];
  history: TaskDetail['history'];
  now: number;
}) {
  if (!t.plan) return null;
  // Only a plan that is not built yet is written again when the request changes.
  const stale = Boolean(t.planBodyHash && t.planBodyHash !== t.bodyHash && (t.state === 'plan_review' || t.state === 'approved'));
  const reading = t.state === 'plan_review';
  const plan = planLayout(t.plan);
  const story = planStory(history);
  const { lead, rest } = splitLead(plan.intro || plan.summary?.body || '');
  const files = planFileRows(t.planFiles, plan.files?.body ?? '');
  const listed = plan.steps ? planSteps(plan.steps.body) : null;
  const steps = checklist ?? listed?.map((text, i) => ({ step: i + 1, text }));
  const done = checklist?.filter((c) => c.status === 'done' || c.status === 'changed').length;
  const risks = plan.questions.reduce((n, x) => n + countItems(x.body), 0);
  const tests = plan.tests ? countItems(plan.tests.body) : 0;
  const news = files.rows.filter((r) => r.isNew).length;

  const go = (id: string) => {
    const el = document.getElementById(id);
    if (el instanceof HTMLDetailsElement) el.open = true;
    el?.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  };
  // What the plan holds, in numbers, each a way to that part.
  const glance = [
    plan.questions.length > 0 && { id: 'plan-risks', n: risks, word: risks === 1 ? 'risk or question' : 'risks and questions', mark: true },
    steps && { id: 'plan-steps', n: steps.length, word: steps.length === 1 ? 'step' : 'steps' },
    files.rows.length > 0 && { id: 'plan-files', n: files.rows.length, word: `${files.rows.length === 1 ? 'file' : 'files'}${news ? `, ${news} new` : ''}` },
    tests > 0 && { id: 'plan-tests', n: tests, word: tests === 1 ? 'test' : 'tests' },
  ].filter((x): x is { id: string; n: number; word: string; mark?: boolean } => Boolean(x));

  return (
    <section id="plan" aria-labelledby="plan-h" className="@container flex scroll-mt-20 flex-col gap-4">
      <header className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <h3 id="plan-h" className={H}>
            {planTitle(t)}
          </h3>
          {stale && <Chip tone="you">Out of date</Chip>}
          {story.writtenAt && (
            <span className="ml-auto text-xs text-dim">
              {story.earlier > 0 && story.earlier < ORDINAL.length ? `The ${ORDINAL[story.earlier]} plan, written ` : 'Written '}
              <time dateTime={story.writtenAt} title={new Date(story.writtenAt).toLocaleString()}>
                {ago(story.writtenAt, now)}
              </time>
            </span>
          )}
        </div>
        <Approved t={t} at={story.approvedAt} />
      </header>
    {glance.length > 1 && (
        <nav aria-label="Plan at a glance" className="flex flex-wrap gap-x-5 gap-y-1 text-[12.5px] text-dim">
          {glance.map((g) => (
            <button key={g.id} type="button" onClick={() => go(g.id)} className="sf-tap group/g flex items-center gap-1.5 rounded-sm hover:text-ink">
              {g.mark && <CircleAlert aria-hidden className={`size-3.5 ${reading ? 'text-you' : 'text-dim'}`} strokeWidth={1.9} />}
              <span className="mono text-ink">{g.n}</span>
              <span className="underline-offset-2 group-hover/g:underline">{g.word}</span>
            </button>
          ))}
        </nav>
      )}

      {stale && (
        <Notice icon={FilePen} label="The request changed" title="The request changed after this plan was written">
          Masna writes a new plan before building. Until it is here, the plan below answers the earlier request.
        </Notice>
      )}
      {overlaps && (
        <Notice icon={GitCompareArrows} label="Overlapping work" title="Unmerged work changes the same files">
          Approve now, or merge that work first so this task builds on it.
          <ul className="mt-2 flex flex-col gap-1.5">
            {overlaps.map((o) => (
              <li key={o.task} className="[overflow-wrap:anywhere]">
                <Link href={`/p/${encodeURIComponent(t.project)}/tasks/${o.task}`} className="font-medium text-ink underline underline-offset-2">
                  #{o.task} {o.title}
                </Link>
                {o.pr && <span> · PR #{o.pr.number}</span>}
                <span className="mono mt-0.5 block text-xs">{o.files.join(', ')}</span>
              </li>
            ))}
          </ul>
        </Notice>
      )}
      {story.earlier > 0 && (
        <details className="group/earlier text-[12.5px] text-dim">
          <summary className="flex cursor-pointer list-none items-center gap-1.5 rounded-sm [&::-webkit-details-marker]:hidden">
            <ChevronRight aria-hidden className="size-3.5 text-faint transition-transform group-open/earlier:rotate-90 motion-reduce:transition-none" />
            {story.why === 'asked' ? 'It replaces an earlier plan you asked to change' : story.why === 'request' ? 'It replaces an earlier plan, written before the request changed' : `It replaces ${story.earlier === 1 ? 'an earlier plan' : `${story.earlier} earlier plans`}`}
          </summary>
          <div className="mt-2 flex flex-col gap-2 pl-5">
            {t.reviseNotes && (
              <div>
                <p className="font-medium text-ink">What you asked for</p>
                <PlanProse size="small" text={keepLines(t.reviseNotes)} />
              </div>
            )}
            <p>
              Masna keeps the newest plan only. When each plan was written is in the{' '}
              <a href="#timeline" className="text-masna underline underline-offset-2">
                timeline
              </a>
              .
            </p>
          </div>
        </details>
      )}

      {/* A plan set aside stays readable, a step back from the page. */}
      <div className={`flex flex-col gap-4 ${stale ? 'opacity-60' : ''}`}>
        {!plan.shaped ? (
          <PlanProse text={t.plan} />
        ) : (
          <>
            {(lead || rest) && (
              <div className="flex flex-col gap-2.5">
                {plan.summary && !plan.intro && <h4 className="text-[12.5px] font-medium text-dim">{plan.summary.title}</h4>}
                {lead && <PlanProse size="lead" text={lead} />}
                {rest && <PlanProse text={rest} />}
              </div>
            )}
            {plan.intro && plan.summary && (
              <div className="flex flex-col gap-2">
                <h4 className="text-[12.5px] font-medium text-dim">{plan.summary.title}</h4>
                <PlanProse text={plan.summary.body} />
              </div>
            )}
          </>
        )}

        {/* What the planner is unsure of is what most needs reading: it is the one tinted part. */}
        {plan.questions.map((x, i) => (
          <section key={`${x.title}-${i}`} id={i === 0 ? 'plan-risks' : undefined} aria-label={x.title} className="scroll-mt-4 rounded-[10px] bg-sunk px-4 py-3.5 ring-1 ring-line-2 ring-inset">
            <h4 className={`flex items-center gap-2 ${H}`}>
              <CircleAlert aria-hidden className={`size-[15px] ${reading ? 'text-you' : 'text-dim'}`} strokeWidth={1.9} />
              {x.title}
              {countItems(x.body) > 0 && <span className={COUNT}>{countItems(x.body)}</span>}
            </h4>
            <PlanProse text={x.body} className="mt-2.5" />
          </section>
        ))}

        {steps ? (
          <Part id="plan-steps" title="Steps" count={steps.length}>
            {checklist && (
              <p className="mb-2.5 text-xs text-dim">
                {done} of {checklist.length} shown as done in the review
              </p>
            )}
            <Steps steps={steps} all={reading || !checklist} />
          </Part>
        ) : (
          plan.steps && (
            <Part id="plan-steps" title={plan.steps.title}>
              <PlanProse text={plan.steps.body} />
            </Part>
          )
        )}

        {files.rows.length > 0 ? (
          <Part id="plan-files" title="Files it will touch" count={files.rows.length} open={reading || files.rows.length <= 8}>
            <Files rows={files.rows} />
            {files.extra && plan.files && (
              <details className="mt-3 text-[12.5px] text-dim">
                <summary className="cursor-pointer rounded-sm underline-offset-2 hover:text-ink hover:underline">In the planner's words</summary>
                <PlanProse size="small" text={plan.files.body} className="mt-2" />
              </details>
            )}
          </Part>
        ) : (
          plan.files && (
            <Part id="plan-files" title={plan.files.title} open={reading}>
              <PlanProse text={plan.files.body} />
            </Part>
          )
        )}

        {plan.tests && (
          <Part id="plan-tests" title="Tests it will add" count={tests} open={reading}>
            <PlanProse text={plan.tests.body} />
          </Part>
        )}

        {plan.scope.map((x, i) => (
          <Part key={`${x.title}-${i}`} id={`plan-scope-${i}`} title={x.title} count={countItems(x.body)}>
            <PlanProse text={x.body} />
          </Part>
        ))}

        {/* The rest is how the planner means to do it: open while you decide, folded once it is built. */}
        {plan.other.map((x, i) => (
          <Part key={`${x.title}-${i}`} id={`plan-part-${i}`} title={x.title} open={reading}>
            <PlanProse text={x.body} />
          </Part>
        ))}
      </div>
    </section>
  );
}
