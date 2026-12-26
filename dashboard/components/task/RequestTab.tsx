'use client';

import type { TaskDetail } from '@api/types.ts';
import Link from 'next/link';
import { ago } from '../../lib/format';
import { keepLines } from '../../lib/plan';
import { externalLabel, safeHttp } from '../../lib/words';
import { Markdown } from '../Markdown';

export function RequestTab({ t, now, workflow }: { t: TaskDetail['task']; now: number; /** The workflow the task runs under, with where to read it. */ workflow?: { name: string; href: string } }) {
  const linear = safeHttp(t.linearUrl);
  const from = t.source === 'linear' ? 'Linear' : t.source === 'github' ? 'the GitHub board' : t.source === 'pr' ? 'your pull request' : 'the dashboard';
  const card = externalLabel(t);
  // A task asked for somewhere else is "from" there; one asked for here and copied out is "synced to" there.
  const outside = t.source === 'linear' || t.source === 'github';
  return (
    <section aria-labelledby="request" className="flex flex-col gap-2">
      <h3 id="request" className="scroll-mt-24 text-[13px] font-[550]">
        Your request
      </h3>
      {t.body.trim() ? <Markdown text={keepLines(t.body.trim())} /> : <p className="text-[13px] text-dim">(no description)</p>}
      <p className="text-xs text-dim">
        From {from}, <time dateTime={t.createdAt} title={new Date(t.createdAt).toLocaleString()}>{ago(t.createdAt, now)}</time>.
        {card && (
          <>
            {' '}
            {outside ? 'It is ' : 'Synced to '}
            {linear ? (
              <a href={linear} target="_blank" rel="noreferrer" className="text-masna underline underline-offset-2">
                {card}
              </a>
            ) : (
              card
            )}
            .
          </>
        )}
        {workflow && (
          <>
            {' '}
            Runs under the{' '}
            <Link href={workflow.href} className="text-masna underline underline-offset-2" title="The workflow this task runs under, fixed when it was created">
              {workflow.name} workflow
            </Link>
            .
          </>
        )}
      </p>
      {t.reviseNotes && t.state !== 'plan_review' && (
        <div className="mt-2">
          <h4 className="text-[12.5px] font-medium text-dim">Last change you asked for</h4>
          <Markdown text={keepLines(t.reviseNotes)} />
        </div>
      )}
    </section>
  );
}
